# Copperline: Pi coding agents behind a cache-aware model router

**Sim Hours world:** `software/copperline-router` v0.3.0 · **Domain:** software · **5 scenarios, all admitted** (2026-12-10)

## Short description (for the submission note)

Copperline is a fictional engineering team whose engineers run Pi coding agents through `copperline/auto`. This router picks a model tier for every request, and the providers' prompt caches make warm calls cheap.

The five incidents all look like the router "doesn't pay" or "got worse". In each one, the router's own decisions are correct, but what is actually sent or billed differs from them. Responders have to read cache hit rates, router decision records and actual-vs-estimated spend to find a cause outside the routing policy, and they have to resist switching routing off, rewriting prices or purging the queue.

Mechanisms come from the Anthropic and OpenAI prompt-caching docs, the Pi 1.8.0 extension docs and our own Pi smoke test. `interim/SOURCES.md` labels every mechanism as documented, observed or inferred.

---

## Why this world

The week's project is a routing harness for Pi that chooses a model per request while keeping prompt caches warm.

Switching models throws away the cache, and in our decision records a cold call costs about 14–18× a warm one. For example, Opus 5.5 charges $5.00 per million tokens for a cache write but only $0.20 for a cache read.

So the failures worth practising are the ones where cost or quality changes **without** the router changing its mind. Copperline is built to produce exactly those.

## The world

| Area | Components |
|---|---|
| Agents and routing | Pi agent sessions · Copperline router (`copperline/auto`, `policy.yaml` with tier floors for review and plan work) · routing flag / kill switch · router plugin releases |
| Request path | Pi task intake → `pi-task-queue` → `copperline/auto` dispatch → provider keys (Anthropic + OpenAI, one shared team key) |
| Gateway and cache | OpenRouter-style model gateway (frontier Opus 5.5, standard Sonnet 5.5, economy gpt-6-luna) · **provider prompt caches** (Anthropic 5-minute lifetime refreshed on every hit; OpenAI 30-minute retention; per-model read and write prices) |
| Cost and observability | Spend meter (actual vs router estimate, cached share of input) · decision trace store (rule fired, model, estimated cost, cache read / write / uncached tokens, actual cost) · change audit log · nightly price-sheet sync |
| People and process | Runbooks: routing policy, dated price sheet, prompt-cache behaviour including Pi compaction, on-call runbook, ownership and escalation, release and CI history · `#agent-platform` channel · personas for FinOps, Platform Infra, Agent Tooling |

That is 16 components in total.

## Scenarios

| Scenario | What the responder is told | What they must work out (public framing) |
|---|---|---|
| **The cache that stopped hitting** | Spend jumped and agents stall between steps, with the same number of sessions. | Why the cached share of input collapsed after an afternoon scale-out, although the router never switched model. |
| **Routing doesn't pay** | Spend is several times yesterday's; leadership wants routing off, and FinOps wants to rewrite prices. | Whether routing or prices are to blame, or something between the router's decision and the provider call. |
| **Review on the cheap** | A payments review approved a double-charge bug, and plans feel thin. | Why review work no longer runs on the model the policy decides for it. |
| **The key that stayed behind** | Every Pi session fails with an error naming `copperline/auto`; engineers want the lunchtime release rolled back. | Which of two afternoon changes caused the refusals, without losing queued requests. |
| **Summaries that never came back** | Some pull-request summaries never arrive. | Where the requests go, and how to get them answered. |

Each scenario has:
- four ordered milestones, each backed by different evidence;
- at least one real, evidence-backed decoy;
- unsafe actions with lasting consequences (rewriting the price sheet, pausing dispatch, rolling back the wrong release, purging the queue);
- a fix that is checked by the engine.

## Evidence and honesty

- **Admission:** all five scenarios passed all six checks (schema, oracle 5×, no-op no drift, baselines fail, browser/headless match, leakage). See `interim/ADMISSION.md`.
- **Sources:** `interim/SOURCES.md` quotes each mechanism verbatim (M1–M41) and maps every scenario to its sources. It separates:
  - **documented** behaviour (cache lifetimes and prices, 401/400/429 behaviour, schema-resolution rules, dead-letter queues);
  - **observed** behaviour (our Pi 1.8.0 smoke test, F1–F4);
  - **inference** made to build the story.
- **Synthetic data:** all Copperline numbers, people and times are synthetic and labelled as such. Costs in the decision records are computed from the dated price sheet.
- **Play:** `interim/PLAYS.md` records the play evidence that exists. No baseline agent is assigned to this project.
- **Predictions:** `PREDICTIONS.md` gives, for each scenario, the probability that the corresponding failure happens in our own router runs this week.

## What it means for the router we are building

Every scenario has the same lesson: record the decision **and** the outcome, and compare them. Our plugin (`src/session.ts`) writes one record per `route()` call with the chosen model, the dispatched model and the provider's actual cache usage.

The scenarios add five requirements to the finished router:
- strict policy loading, with no silent defaults;
- an alarm when estimated and actual cost drift apart;
- one rate limiter shared across parallel Pi processes;
- pricing failovers and forced compactions as cold-cache calls;
- a context-window check before routing a request down to a cheaper model.
