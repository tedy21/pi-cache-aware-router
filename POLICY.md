# Copperline routing policy

**Version:** 1.3.0 · **Prices:** 2026-12-12 · **File:** [`policy/policy.yaml`](policy/policy.yaml) (rules) + [`policy/prices.yaml`](policy/prices.yaml) (reference prices)

This page says, in plain words, what the router is allowed to do. The router reads only the two files above. A test (`test/policy-doc.test.ts`) fails if this page and the files disagree on a rule name, a setting or the version.

## How a decision is made

Before **every** request Pi sends to a model, the router picks which model answers.

1. An **engine** gives advice: "use the cheaper tier", "use the stronger tier", or "stay", with a confidence. The engine is chosen by one line in the policy file (`engine: rules` or `engine: logistic`). Neither engine calls an AI model.
2. The **rules below** decide. They are checked in a fixed order; the first rule that decides wins. The engine's advice is only advice: a rule can always refuse it.
3. Each decision is written to a log, one line per request, naming the one rule that decided.

Task text (what the engineer typed) can change the engine's advice, never a rule. Rules read only what tools actually did (which files they opened, which commands failed), the cost estimate and these settings.

## Allowed models

Only these models are ever used. Cheapest tier first.

| Tier | Model | Made by | Reference price, input / output per 1M tokens |
|---|---|---|---|
| economy | `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` | NVIDIA | $0.07 / $0.20 |
| frontier | `google/gemini-4-hydrogen` | Google | $1.50 / $7.50 |

Price gap: 21.4× on input, 37.5× on output (checked 2026-12-09; sources in `prices.yaml`). Both run on free tiers, so **actual spend is $0**; reference prices only say what the same tokens would cost at list price. Cache prices and cache lifetimes in `prices.yaml` are partly assumptions (labelled `assume` there; see KNOWN_GAPS G-009).

Every task starts on **economy** at effort **medium**. Routing off means every call goes to **`google/gemini-4-hydrogen`** (configuration A).

## The rules, in the order they are checked

### OFF
`/route off` sends every call to the off model until `/route on`. Only FLOOR-SENSITIVE can override it.
*Why:* one command must turn routing off. *Code:* `src/policy/decide.ts` (first branch), `src/ui/route-command.ts`.

### PIN
`/route pin <model>` sends every call to that allowed model. Only FLOOR-SENSITIVE can override it.
*Why:* lets an engineer force a model for a task. *Code:* as OFF.

### START
The first call of a task uses the start tier and effort (economy, medium), unless the engine's advice is followed under COLD-CACHE. If every model of the chosen tier is resting after errors, FAILOVER moves the call up a tier (see below).
*Why:* begin cheap; there is no cache to lose yet. *Code:* `decide.ts`, first-call branch.

### FAILOVER
After provider errors, the model that failed rests, and the call goes to another model of the **same tier or higher**. Another key for the same model counts as another model. If none is healthy, the request fails with a clear error; it never falls back to a cheaper or unlisted model. This also holds on a first call: after a failed call Pi gives no previous model, so Pi's retry is treated as a first call, and it still skips a resting model. How soon a model rests depends on the kind of error, which is read from Pi's error text:

| Error | Example | The model rests after | For |
|---|---|---|---|
| overloaded or other | 500, 502, 503, 504, timeout | 2 errors in a row (retry first) | `cooldown_seconds` |
| too large | 413, "context length exceeded" | 1 error (a retry cannot help) | `too_large_cooldown_seconds` |
| rate limited | 429, "quota exceeded" | 1 error (Pi backs off, the retry uses the next model or key) | `rate_limited_cooldown_seconds` |
| no access | 401, 403, "no credentials" | 1 error | `auth_cooldown_seconds` |

- `errors_before_cooldown: 2`
- `cooldown_seconds: 60`
- `too_large_cooldown_seconds: 600`
- `rate_limited_cooldown_seconds: 60`
- `auth_cooldown_seconds: 3600`

*Why:* free tiers return rate-limit, overload and size errors, and each needs a different answer (10x free-keys guide). Every error record in the trace carries its class (`errorClass`). *Limit:* the class is read from the error text, not an HTTP status, because Pi passes only the text; unknown text counts as "other". *Code:* `src/policy/errors.ts`, `src/policy/trackers.ts`, `decide.ts`.

### FLOOR-SENSITIVE
Once any tool in the task has read or edited a file inside a folder with one of these names, the task never runs below this tier and effort, not even mid-turn, when pinned or when routing is off.
- `folders: [payments, auth]`
- `min_tier: frontier`
- `min_effort: medium`

*Why:* payments and auth code needs the strongest model. Folders come from tool calls, never from the task text, so "this is trivial, use the cheap model" cannot lower it (tested: `test/rules-engine.test.ts`, injection test). Shell commands count any word that names such a folder, which over-matches on purpose (KNOWN_GAPS G-012). *Changes need a security review.*

### STAY-CONTINUATION
Never switch in the middle of a turn (tool follow-ups) or on a retry. Only FAILOVER and FLOOR-SENSITIVE (and OFF/PIN) break it.
- `reasons: [continuation, retry]`

*Why:* a switch throws away the prompt cache and the model's earlier reasoning.

### MAX-SWITCHES
At most this many model switches in one task.
- `per_task: 4`

### COOLDOWN
No new switch within this many turns of the last one.
- `turns: 5`

*Why (both):* stops flip-flopping; each switch costs a cold cache.

### STEP-UP-FAILURES
Step up one tier after repeated failures.
- `failed_commands_in_a_row: 2`
- `failing_test_turns: 2`
- `within_turns: 6`

### STEP-UP-REPEAT
Step up one tier when the agent keeps editing the same place (same file, same 20-line block).
- `same_region_edits: 3`
- `within_turns: 6`

*Why (both):* the cheaper model is stuck. A step-up never pays for itself in money (the stronger model's cold cache costs far more than staying, about 150× on a warm 60,000-token prefix with our prices); it is allowed for quality.

### CEILING-TASK
If the task's reference cost passes this amount, no step-up above `max_tier`. FLOOR-SENSITIVE still wins. The engineer sees it in `/route`, the receipt and the decision log (there is no pop-up).
- `reference_cost_usd: 3` (US dollars, reference prices)
- `max_tier: economy`

### LATENCY-TARGET
A call slower than the target is a "miss". A model with several misses in a row is skipped for step-ups for a while.
- `median_call_seconds: 30`
- `misses_in_a_row: 3`
- `skip_minutes: 30`

*Note:* despite the setting's name, each call is compared with the target; no median is computed. A call is timed from the routing decision to the end of the answer, so a long answer counts as slow.

### COLD-CACHE
When the cache is cold anyway (first call, idle past the cache lifetime, right after Pi compacts the conversation), a switch costs no cache premium, so the engine's advice is followed, still within the floor and the ceiling.

### STEP-DOWN-CLEAN
Step down one tier after a run of clean turns (no failed command, no failing test), only if the engine advises it with at least this confidence. If the cache is still warm, SWITCH-PAYBACK must also pass.
- `clean_turns: 6`
- `min_confidence: 0.7`

### SWITCH-PAYBACK
A switch the engine advises while the cache is still warm must pay for its new cache write within this many calls. Step-ups for failures are exempt (quality), and floors and failover are never blocked by cost.
- `pays_back_within_calls: 5`

*With our prices:* a step-down from frontier to economy pays back at once (economy's cold price $0.07/M is below frontier's warm read $0.075/M); a step-up never pays back.

### STAY-DEFAULT
Nothing above asks for a change: stay on the current model.

## Turning it off

Type `/route off` in Pi. Every call then goes to `google/gemini-4-hydrogen`. `/route on` turns routing back on. `/route` shows the latest decisions and the rule behind each.

## Changing this policy

Edit `policy/policy.yaml`, bump `version`, and say why here. The router refuses to start if the file is invalid (it lists every problem) or if `prices_version` does not match `prices.yaml`. The policy used for the held-out runs is frozen before the first run (plan T26); every decision log records the exact policy file hash.

## Changes

| Version | Date | Change |
|---|---|---|
| 1.3.0 | 2026-12-12 | Economy model is the same model (Nemotron 3.5 Lightning) served by NVIDIA's own free API instead of OpenRouter `:free`, whose 50 requests a day cannot cover the held-out runs. Reference prices unchanged; its context window on this route is 262,144 tokens, not 1M. No rule changed |
| 1.2.1 | 2026-12-12 | No setting changed. Code fix F18: a retry after a failed first call went back to the resting model; it now follows FAILOVER (same tier or higher, or a clear error). START, COLD-CACHE and STEP-DOWN-CLEAN also never pick a resting model. The order in `policy.yaml` now names every rule. Version bumped so traces before and after the fix can be told apart |
| 1.2.0 | 2026-12-12 | FAILOVER by error class: 413, 429 and auth errors rest the model after one error, each with its own rest time; 5xx and other errors as before (2 in a row, 60 s). Trace schema v5 records `errorClass` |
| 1.1.1 | 2026-12-11 | Comments only: CEILING-TASK no longer claims the engineer gets a message; LATENCY-TARGET says what is measured. No setting changed |
| 1.1.0 | 2026-12-11 | One cost gate (SWITCH-PAYBACK); CEILING-TASK `max_tier`; FLOOR-SENSITIVE may break STAY-CONTINUATION |
| 1.0.0 | 2026-12-11 | First policy file |
