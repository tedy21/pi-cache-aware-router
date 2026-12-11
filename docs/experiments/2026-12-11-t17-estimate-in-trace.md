# T17: the stay-versus-switch estimate is written in every decision record (2026-12-11)

**Goal:** show that, inside Pi 1.8.0, each decision record carries the cost estimate made *before* the call (BRIEF R3), in a form the actual usage can later be checked against.

**Setup:** image `pi-router-dev:1.8.0`, `scripts/pi-docker.sh`, policy 1.0.0 / prices 2026-12-09, **no provider keys**.

```
$ scripts/pi-docker.sh -e /opt/router/src/index.ts --model copperline/auto -p "Reply with the word ok."
Virtual model copperline/auto routed to openrouter/nvidia/nemotron-3.5-lightning:free, which has no credentials.
```
Decision record (`.sandbox/.router/traces/01a26536-29c6-725a-8d03-60aeb899ca60.jsonl`, abridged):
```
"estimate": { "current": openrouter/nvidia/nemotron-3.5-lightning:free,
  "shape": {"prefixTokens":0,"newInputTokens":0,"expectedOutputTokens":0},
  "shapeSource": {"prefixTokens":"first_call","newInputTokens":"unknown_counted_as_zero","expectedOutputTokens":"first_call"},
  "stay": {"cache":"cold","coldReason":"first_call", "usd": {"total":0}, ...},
  "switches": [{ "switchTo": {"model": google/gemini-4-hydrogen, "coldReason":"model_changed", ...}, "paysBackWithinCalls":0 }] }
```

## Findings
| # | Finding | Evidence |
|---|---|---|
| F8 | On the first call of a session, Pi's `ctx.getContextUsage()` gives no token count inside `route()`, so the first estimate cannot know the prompt size. The record says `unknown_counted_as_zero` instead of guessing | observed (this run) |

Unit tests: `test/estimator.test.ts` (17: the brief's 60k example, 5× dearer, break-even after 5 calls, cold moments, TTL from request start, our real pair) and `test/session.test.ts` (8 more: warm/cold/compaction/effort/failed-call wiring).
Not yet observed: warm-cache estimates against real `cacheRead` counts (needs keys: T05, E3, E6).
