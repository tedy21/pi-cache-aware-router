# Routed harness: architecture

> **Status, 2026-12-11: planning document (written 12-08/09), superseded by [`DESIGN.md`](../DESIGN.md) for what is built.** Not built as described here: the per-error actions in §2 (413 / 429 / 503 are all handled alike by FAILOVER; plan T21b, KNOWN_GAPS G-017), the `reason: "health:…"` field, key aliases / a second Gemini project, and `scripts/replay` (§4). The decision order in §1 is also older: the policy now decides after the engine (`src/policy/decide.ts`). Kept unchanged below as the record of the plan.

The models are B (default) = Nemotron 3.5 Lightning via OpenRouter `:free` and A = Gemini 4 Hydrogen direct from Google; see [MODEL_CHOICE.md](MODEL_CHOICE.md).
Labels: [doc] Pi/provider docs · [run] observed · [assume] still to verify. This page feeds DESIGN.md (T30a).

```mermaid
flowchart LR
  subgraph C[Docker container: Pi 1.8.0, non-root, no caps]
    PI[Pi agent loop] -->|every request| R["copperline/auto<br/>route()"]
    R --> POL[Policy: floors, ceilings]
    POL --> ENG[Engine: rules / logistic]
    ENG --> HL[Health ledger:<br/>per route cooldowns]
    HL -->|model + provider id| PI
    PI -->|message_end: usage, stopReason, error| OBS[Observer]
    OBS --> HL
    OBS --> TR[(traces/*.jsonl)]
  end
  PI -->|"provider openrouter<br/>(OPENROUTER_API_KEY)"| ORB[B: Nemotron 3.5 Lightning :free]
  PI -->|"provider google<br/>(GEMINI_API_KEY, project 1)"| GA1[A: Gemini 4 Hydrogen]
  PI -.->|"provider google-p2<br/>(GEMINI_API_KEY_P2, project 2, optional)"| GA2[A: Hydrogen, 2nd project]
  ENV[.env on host, git-ignored] -->|--env-file only| C
```

## 1. How a request is routed
Pi calls `route()` on the virtual model `copperline/auto` before **every** model request [doc; run, F4]. `route()` returns a concrete model plus a provider id; Pi sends the request with that provider's key. It never changes the request body: no `context` or `before_provider_request` mutation (R5, G6).
Decision order (each step can only *raise* the tier, never lower a floor):
1. **Policy floor**: e.g. paths under `payments/` or `auth/` require A. Task text cannot lower it (R1).
2. **Engine**: start on B. Step up to A on run signals: a failed command, failing tests after an edit, the same region edited ≥3 times, ≥N turns with no progress (R6). Step back down to B after K clean turns, and only when the stay-versus-switch estimate says the switch pays (R3).
3. **Health ledger**: if the chosen route is cooling down (below), take the next healthy route for the same tier, then the other tier. The ledger never picks a model below the policy floor; if no allowed route is healthy, `route()` fails loudly.

## 2. Errors: when to switch key, model, or provider
The router sees errors after the fact, in `message_end` (`stopReason: "error"`, error text). The *next* `route()` call acts on them. Pi's own retry runs first (`retry.maxRetries` 3, backoff from 2 s [doc]). Whether Pi's retry goes back through `route()` is **[assume]**, tested with E1.

| Error | Meaning | Router action | Changes |
|---|---|---|---|
| 413 / "prompt too long" | Request over the free limit | No retry on the same route. Mark that route `too_small` for prompts of this size; next call goes to the other provider (Hydrogen and the `:free` B both accept 1M-token context [doc, Pi catalog]). Never truncate the prompt outside a sub-task. | provider |
| 429 | Rate or daily limit | Read `Retry-After` / `X-RateLimit-*`. Cool the route until reset, then use the next key. A second key helps only for Gemini **in another project**; OpenRouter keys share one limit [doc]. With no key left, switch provider. | key → provider |
| 503 | Provider overloaded | Let Pi retry with backoff. After 2 failed decisions in a row on a route, cool it for 60 s and use the other key or provider. | key → provider |

Every switch costs a cold cache and drops thinking blocks (`switch.loses`, R5). The trace records it as `reason: "health:429"`, not as an engine choice, so error-driven switches are counted apart from policy-driven ones.

## 3. Tokens and cost, every call
- `message_end` gives provider-reported usage: uncached input, cacheRead, cacheWrite, output (`actual.*`, trace schema v1, already implemented).
- **Actual spend** is $0 by construction: Pi's catalog prices `:free` and free-tier calls at $0. Pi's `piCatalogCostUsd` is therefore **not** reference cost.
- **Reference spend** comes from our own versioned price table (`policy/prices.yaml`: model, input, cacheRead, output, source URL, date checked): `uncached × in + cacheRead × cacheRead + output × out`. For B we use the *dearest* listed host, so the reference figure is never understated.
- The receipt and RESULTS.md show both side by side: `actual $0.00 | reference $X.XX (prices checked 2026-12-09)`. Reference spend is an estimate of list cost, not money saved.

## 4. Replayable decision log
One JSONL record per decision in `traces/<session>.jsonl` (R8): engine inputs and output, policy rule fired, previous and chosen model, **provider id and key alias** (`google-p1`, never the key itself), the reason (`engine:*`, `policy:*`, `health:<status>`), stay and switch estimates, actual usage, outcome and error. The health ledger's state before each decision goes into the record too, so `scripts/replay` can re-run any policy over old traces and get the same choices.

## 5. Keys stay out of the repo
- Keys live only in `.env` (git-ignored; `.env.example` holds names, never values). `scripts/pi-docker.sh` passes them with `--env-file`. They are never exported in the host shell, and Pi never runs on the host [run, T04].
- Extra keys are extra Pi providers in `models.json` with `apiKey: "$GEMINI_API_KEY_P2"` (environment interpolation [doc]), so the file holds no secret.
- Traces record key *aliases* only. Gate G7 before each submission: `git log -p | grep -E "AIza[0-9A-Za-z_-]{35}|sk-or-v1-[0-9a-f]{20,}"` must be empty (it matches real key shapes, so this line does not match itself).

## 6. Testing on real coding work, not only a smoke task
1. **Unit**: one test per policy rule, per signal, and per error row in section 2. Fake provider errors (413/429/503) drive the health ledger.
2. **Container integration**: a scripted Pi session in a fixture repo with a failing test. Checks: B starts, a failed test triggers step-up to A, and a forced 429 makes the next decision switch route. The trace must show all three.
3. **Harbor, tuning tasks**: 2–3 SWE-rebench tasks that are *not* held out, run as A, B and routed, with `plugin_loaded` in the Harbor trace (R9). This is where real limits show up (OpenRouter 50/day).
4. **Held-out**: A, B, Best on every held-out id, run only after the policy is frozen (T26–T27).
