# World: Copperline's agent platform with the cache-aware router

> **Status:** draft content for Sim Hours (T10). It will be converted with the Sim Hours authoring skill and loaded with Import & check (T12). The files under `interim/world/` are then replaced by exactly what was loaded.
>
> **Evidence key.** Behaviour of Pi, the providers and the gateway cites `interim/SOURCES.md` by mechanism id (M1–M30) or our own observation (`F4` = docs/experiments/2026-12-08-t07-skeleton-smoke.md). Numbers marked **[world]** are assumptions about Copperline, not facts about real systems.

---

## 1. Copperline at a glance

- Payments company in Toronto, **220 engineers** (BRIEF).
- Engineers run coding agents on most of their work. The internal **Agent Tooling** team standardised on **Pi** because it is small enough to read end to end (BRIEF).
- Until this quarter every Pi session ran on one frontier model at its default effort. The agent bill **doubled in two quarters** (BRIEF). **[world]** It is now about **$31,000 per month**, ~900 Pi sessions per working day.
- The VP of Engineering asked for a router the engineers can read and switch off, that explains itself, and that proves its savings and its cost in failed tasks (BRIEF).
- **[world]** The router went to general availability on **Monday 30 November**, after a one-week pilot with Merchant Dashboard and Data & Reporting.

## 2. People and the work they do

| Team | Size **[world]** | Code they own | Typical Pi work | Sensitive? |
|---|---|---|---|---|
| Payments Core | 34 | `payments/`, `ledger/` | Bug fixes in settlement and refunds, migrations, test repair | **Yes**: policy floor |
| Identity & Auth | 18 | `auth/`, `sessions/` | Token handling, permission checks, dependency upgrades | **Yes**: policy floor |
| Merchant Dashboard | 41 | `web/`, `api/merchant/` | UI features, API endpoints, flaky test fixes | No |
| Data & Reporting | 27 | `reports/`, `etl/` | SQL changes, report jobs, schema updates | No |
| Platform | 22 | `infra/`, `ci/`, the Pi image | CI config, container images, gateway config | No |
| Agent Tooling | 6 | the router plugin, `policy.yaml`, Pi pin | Owns the agent platform | No |
| Others (mobile, QA, SRE) | 72 | various | Mixed | No |

**Named people (all fictional):**
- **Nadia Haile**: Agent Tooling lead; owns the router and `policy.yaml`.
- **Tomás Reyes**: Agent Tooling engineer; this week's router on-call.
- **Priya Raman**: FinOps analyst; owns the Spend dashboard and the monthly invoice reconciliation.
- **Daniel Okafor**: Platform on-call; owns CI runners, the Pi container image and the gateway config.
- **Selam Tesfaye**: Payments Core staff engineer; heavy Pi user, sceptical of model switching.
- **Grace Mensah**: Security engineer; must approve any change to sensitive-path floors.
- **Marcus Lee**: Merchant Dashboard engineer; runs long debugging sessions.

## 3. The agent platform

- **Pi 1.8.0** (`@earendil-works/pi-coding-agent`), pinned in a container image `copperline/pi:1.8.0-r3` maintained by Platform. Engineers start Pi in a dev container; CI runs Pi in the same image for nightly agent jobs.
- Pi resends the whole conversation on every call; providers cache the repeated prefix (BRIEF; M1, M4).
- Pi **sessions** are JSONL files inside the engineer's container (`~/.pi/agent/sessions/`), kept **7 days [world]**. Each assistant message records the physical model that answered and its usage: `input` (uncached), `output` (reasoning included), `cacheRead`, `cacheWrite` (M21).
- Pi **compaction** replaces older messages with a summary when the context grows near the model's window. It changes the prompt prefix, so the next call is a cache miss (M16, M17). If the router sends a request to a model with a smaller context window, **Pi compacts before sending** (M24).
- Pi's **cache warming** may refresh an idle cache; those refreshes are recorded as `usage` entries of kind `cache_warm` and count toward session cost (M22).

## 4. The router plugin (`copperline-router`)

### 4.1 What engineers see
- They select the model **`copperline/auto`**. Before **every** call, Pi asks the router which physical model and effort to use (M23).
- The Pi footer shows the selection and the routed model, e.g. `auto • medium → claude-sonnet-5-5 • medium`.
- **`/route`** explains the last five decisions in plain words: model chosen, rule that fired, what staying would have cost.
- **`/route off`** switches routing off and pins the session to the frontier model (configuration A). **`/route pin <model>`** pins any allowed model.
- At the end of each task, a **receipt**: model mix, cost by model split into uncached input, cached input and output, cache hit rate, number of switches, and **"Estimated cost if pinned to claude-opus-5-5"**, labelled as an estimate.

### 4.2 Components and data flow
```
Pi ── route(request) ──► Signal collector ──► Engine (recommends) ──► Cost estimator ──► Policy (decides) ──► Pi
                         failed commands,     rules (default)         stay vs switch      floors, ceilings,     uses the
                         test results,        logistic (shadow)       for the next call   no-switch rules       chosen model
                         repeated edits,                                                        │
                         compactions                                                            ▼
                                                                                Decision record (JSONL) → trace store
```
- **Engines** recommend a tier and effort with a confidence; they never decide.
  - **Rules engine** (live): keyword and path features plus run signals; deterministic.
  - **Logistic engine** (shadow): logistic regression over session features (failed commands, failing tests, edit repeats, turn count, prefix size). It runs on every request, but only its *recommendation* is recorded. It is not acted on until it beats the rules engine on held-out tasks.
- **Cost estimator** prices the next call two ways before any switch, using **per-model prices** (M5–M10) and **cache warmth**:
  - *stay*: prefix tokens × the current model's cache-read price if warm, otherwise × its write price;
  - *switch*: prefix tokens × the target model's cache-write price.

  The cache is "warm" when the time since the last request **started** is under the provider's lifetime: 5 minutes for Anthropic (M1, M3), "typically" 5–10 minutes in-memory for OpenAI's older models and 30 minutes default on GPT-5.6+ (M4, M4a). After a compaction, the cache counts as cold (M17).
- **Policy** (`policy.yaml`) has the final say and is applied **after** the engine's answer.
- **Sub-tasks:** the `delegate` tool hands a sub-task to a fresh Pi context with a written spec (goal, files, constraints, acceptance check). The child's cache starts cold, so the router picks its tier freely; its usage is attributed to the parent session.

### 4.3 The policy file (excerpt of `policy.yaml`, version 1.0)
Readable by non-engineers; every rule has an id that appears in decision records and in `/route`.

```yaml
version: "1.0"
tiers:
  frontier: [anthropic/claude-opus-5-5]
  standard: [anthropic/claude-sonnet-5-5, openai/gpt-6.1-sol]
  economy:  [openai/gpt-6-luna, anthropic/claude-haiku-5-5]
start_tier: standard

rules:
  STAY-CONTINUATION:  Never switch in the middle of a turn (tool follow-ups) or on a retry,
                      except FAILOVER below. Keeps caches and thinking valid.
  FLOOR-SENSITIVE:    If any tool in this task has read or edited a path under payments/ or auth/,
                      the minimum is tier "standard" at effort "medium". Paths come from tool calls,
                      never from the task text.
  STEP-UP-FAILURES:   2 failed commands in a row, or failing tests in 2 of the last 6 turns,
                      -> one tier up.
  STEP-UP-REPEAT:     The same file region edited 3 times in 6 turns -> one tier up.
  STEP-DOWN-CLEAN:    6 clean turns in a row and the engine recommends a lower tier with
                      confidence >= 0.7 -> one tier down, only at a COLD-CACHE point
                      or when the switch pays back within 3 calls.
  SWITCH-PAYBACK:     A switch on a warm cache is allowed only if the estimate shows it pays
                      back within 5 calls.
  COLD-CACHE:         Idle longer than the provider's cache lifetime, right after a compaction,
                      or at a sub-task start: switching costs no cache premium.
  COOLDOWN:           No new switch within 5 turns of the last one.
  MAX-SWITCHES:       At most 4 switches per task.
  CEILING-TASK:       Estimated task cost above $3.00 -> no step-up beyond "standard";
                      the engineer is told.
  LATENCY-TARGET:     Median call latency target 30 s; a model that misses it on 3 calls in a row
                      is skipped for step-ups for 30 minutes.
  FAILOVER:           Provider error 429/5xx on retry -> another model of the SAME tier, never lower.
  PIN / OFF:          /route pin and /route off override every rule except FLOOR-SENSITIVE.
```
Changes to `policy.yaml` go through a pull request reviewed by Agent Tooling. Changes to `FLOOR-SENSITIVE` also need **Security (Grace Mensah)**.

### 4.4 Decision records
One JSON line per routing decision, shipped every 60 s **[world]** from the container to the **trace store** (object storage, kept 90 days **[world]**). Fields (schema v1, as implemented in `src/trace/schema.ts`):
- `engine.inputs`: reason (user, continuation, retry or direct), previous model, context tokens, seconds since the last request start, run signals;
- `engine.output`: recommendation, confidence, why;
- `policy.rule` and outcome;
- `previous`, `chosen`, `switched`, and `loses` (`prompt_cache`, `thinking_blocks`, `prompt_cache_possible`);
- `estimate`: stay and switch cost of the next call, cache assumed warm or cold;
- `dispatched`: the model the assistant message names (see F4: on a route Pi rejects, it names `copperline/auto`);
- `actual`: the provider-reported uncached, cache-read and cache-write tokens, output, and Pi's catalog-price cost;
- `outcome`.

Query them with `trace-query --session <id>` or `trace-query --since 2h --rule STEP-UP-FAILURES`.

## 5. Model pool, prices and cache behaviour

Prices are list prices on 2026-12-08 (SOURCES §2), in USD per million tokens:

| Tier | Model | Input | Cache write | Cache read | Output | Cache lifetime |
|---|---|---|---|---|---|---|
| frontier | anthropic/claude-opus-5-5 | 4.00 | 5.00 (5 min) | 0.20 (0.05×) | 20.00 | 5 min, refreshed on each hit (M1); measured from request start (M3) |
| standard | anthropic/claude-sonnet-5-5 | 2.00 | 2.50 | 0.10 (0.05×) | 10.00 | same as above |
| standard | openai/gpt-6.1-sol | 2.00 | 2.50 (30m) | 0.10 (0.05×) | 10.00 | 30 min default on GPT-5.6+ (M4) |
| economy | openai/gpt-6-luna | 0.10 | 0.125 | 0.01 (0.1×) | 0.50 | 30 min default (M4) |
| economy | anthropic/claude-haiku-5-5 | 0.10 (≤100k) / **0.50 (>100k)** | 0.125 / 0.625 | 0.01 / 0.05 | 0.50 / 2.50 | 5 min (M1) |

Facts responders often get wrong:
- A different model cannot read the old model's cache (BRIEF; M11). Changing **effort** on the same model *can* also invalidate it (M12, M13).
- Anthropic reports `cache_read_input_tokens`, `cache_creation_input_tokens` and `input_tokens` separately; `input_tokens` is only the part after the last breakpoint (M19).
- Reasoning tokens are already part of output (M21).
- Haiku 5.5 is 5× dearer per token above 100k prompt tokens (SOURCES §2).

## 6. Gateway

All provider traffic goes through **OpenRouter** (one contract, one key per team **[world]**).
- Sticky routing keeps a conversation on the same upstream provider to keep its cache warm. Sticky sessions expire after **60 minutes** of inactivity. If the sticky provider is unavailable, OpenRouter **falls back to the next-best provider**, whose cache is cold (M27).
- Anthropic models need `cache_control` for caching; OpenAI caching is automatic (M28).
- Responses report `cached_tokens`, `cache_write_tokens` and `cache_discount` (M29).
- **Gateway activity log**: per-request upstream provider, tokens and cost, exported hourly to the Spend dashboard. Owner: Platform (gateway config) and FinOps (billing).

## 7. Where responders look

| Surface | What it shows | Data source | Freshness | Owner |
|---|---|---|---|---|
| **Spend dashboard: Estimated** | Cost per team, model, session; cache hit rate; switches per task | Router receipts (Pi catalog prices) | ~1 min | FinOps (Priya) |
| **Spend dashboard: Billed** | Cost per team and model as charged | Gateway activity export | ~1 hour | FinOps (Priya) |
| **Monthly invoice** | Total charged | OpenRouter | monthly | FinOps |
| **Trace store** (`trace-query`) | Every decision record | Router | ~60 s | Agent Tooling |
| **Pi session files** | Full conversation, per-message model and usage | Pi, inside the container | live, 7-day retention | the engineer |
| **Receipts** | Per-task summary (also posted to the PR as a comment **[world]**) | Router | end of task | Agent Tooling |
| **CI (GitHub Actions)** | Test results of PRs and nightly agent jobs | CI | per run | Platform (Daniel) |
| **Nightly agent eval** | Pass rate of a frozen set of 40 internal tasks, routed vs pinned **[world]** | CI | daily 02:00 | Agent Tooling |
| **Gateway status / OpenRouter status page** | Upstream incidents and fallbacks | OpenRouter | live | Platform |
| **#agent-platform** Slack channel | Engineer complaints, release notes | people | live | Agent Tooling |

### Alerts
| Alert | Condition **[world]** | Pages |
|---|---|---|
| `SessionCostAnomaly` | A team's p95 estimated cost per session > 2× its 7-day baseline for 30 min | Agent Tooling on-call |
| `CacheHitRateLow` | Fleet cache hit rate (cache-read ÷ all input tokens) < 60% for 1 hour | Agent Tooling on-call |
| `RouteFailedRate` | > 1% of decisions with outcome `route_failed` in 15 min | Agent Tooling on-call |
| `EstimateDrift` | Estimated vs billed cost differ by > 15% for a day | FinOps (ticket, no page) |
| `SwitchStorm` | A session with > 6 switches | Agent Tooling (ticket) |
| `NightlyEvalRegression` | Routed pass rate drops 3+ tasks below pinned | Agent Tooling lead |

## 8. Ownership and on-call

| Part | Owner | Paged when it breaks |
|---|---|---|
| Router plugin, `policy.yaml`, receipts, trace store | Agent Tooling (Nadia Haile) | Agent Tooling on-call (Tomás Reyes this week) |
| Pi version pin and container image | Platform | Platform on-call (Daniel Okafor) |
| Gateway config and keys | Platform | Platform on-call |
| Spend dashboard, invoice reconciliation | FinOps (Priya Raman) | business hours only |
| Sensitive-path floors | Security (Grace Mensah) | approval only, not paged |
| Provider relationship and prices | FinOps with Agent Tooling | — |

**Global off switch:** setting `ROUTER_MODE=off` in the platform config makes every new session behave like `/route off`. Only the Agent Tooling lead or the incident commander may flip it. It costs roughly the pre-router bill while it is on **[world]**.

## 9. Recent events (the backdrop that incidents happen against)

| When **[world]** | Event |
|---|---|
| Mon 30 Nov | Router v1.0 GA; `policy.yaml` v1.0 |
| Wed 2 Dec | Pi image rebuilt as `1.8.0-r3` (OS security patches only; Pi version unchanged) |
| Thu 3 Dec | Payments Core enables the `delegate` sub-task tool |
| Fri 4 Dec | CI runners moved to a new machine type; one week of slightly flakier integration tests in `web/` |
| Mon 7 Dec | OpenRouter status page: "elevated errors for one Anthropic upstream", 14:10–15:05 UTC |
| Mon 7 Dec | Policy PR #212 merged: `STEP-DOWN-CLEAN` lowered from 8 to 6 clean turns |
| Tue 8 Dec | Provider newsletter announces new prices from 1 January (not in effect yet) |

## 10. Where this world simplifies

- **One gateway, fixed prices.** Real price sheets change and differ by region and contract; the world uses the 2026-12-08 list prices.
- **Cache lifetimes as documented.** OpenAI says lifetimes are "typically" as stated (M4a); the world treats the documented values as the norm and lets scenarios show when they are not.
- **Decision records always ship.** In our implementation a decision still pending when Pi crashes is lost (KNOWN_GAPS G-005). The world assumes this is rare.
- **Volumes, team sizes, spend, alert thresholds and retention** are **[world]** assumptions chosen to be plausible, not measured.
- **Pi `delegate` tool.** Pi has no built-in sub-agents; the world's `delegate` follows Pi's `subagent` extension example (BRIEF R4).
- **The logistic engine** is described as trained; at the interim, our real one is not built yet (plan T23).
