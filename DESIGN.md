# Design: a cache-aware router for Pi

A Pi 1.8.0 extension (`src/index.ts`) registers the virtual model `copperline/auto`. Labels: **[obs]** our runs (`docs/experiments/`), **[doc]** Pi/provider docs, **[test]** tests.

```
Pi agent loop ──route(request) before EVERY model call──▶ RouterSession (src/session.ts)
  tool events ─▶ SignalCollector (failures, failing tests, edit regions, clean turns, paths)
                 CostEstimator   (stay vs switch for the next call)
                 Engine.recommend ─▶ advice: tier, effort, confidence   (rules | logistic)
                 decide(policy)   ─▶ model + effort + ONE rule id       (src/policy/decide.ts)
  message_end ─▶ provider usage joined to the decision ─▶ one JSONL trace record
```

## Engines and their shared interface
`Engine.recommend(EngineInput) → Advice {tier, thinkingLevel, confidence, rule, why}` (`src/engines/engine.ts`). The engine **advises**; the policy **decides**. Engines see run signals, tier, cache state, context size and task **hint ids** (a fixed keyword list such as `hard:refactor`; task text is never stored), but no file paths: floors belong to the policy.
- **E-A rules** (`rules.ts`): first match of E-TROUBLE → E-CLEAN-RUN → E-HARD-TASK → E-EASY-TASK → E-NO-EVIDENCE.
- **E-B logistic** (`logistic.ts`): p(trouble soon) from 8 features; up at ≥ 0.6, down at ≤ 0.25. Weights: **hand-set prior, not trained** (G-016).
- Swapped by one line, `engine:` in `policy/policy.yaml` [obs F12]; both pass one contract suite [test].
- Floors apply **after** the advice: "this is trivial, use the cheap model" moves the advice to economy, and the `payments/` floor still holds [test].

## Levels of routing and the context each receives
- **Per call:** every request, tool follow-ups and retries included, goes through `route()` with the full conversation, previous model and reason [doc]. The router picks model and effort only; it never edits the context.
- **Sub-task:** when explicitly enabled at startup (`COPPERLINE_SUBTASKS=1`), the parent model can call `routed_subtask` with a written spec (goal, context, files, deliverable). The same engine and `decide()` pick its model as the first call of a fresh task, under the parent's mode, floors (parent paths + spec files), ceiling and model health. It runs as a child `pi -ne --no-session` whose whole context is the spec. Usage returns via `pi.appendUsage` and counts toward the ceiling; a `subtask` record traces it. The parent's context and cache are untouched: never a switch [obs F27, `traces/demo/`]. The tool is registered at extension load only; no `session_start` handler changes active tools. Harbor enables it for Best and leaves A/B's original tool list intact. Existing held-out runs predate this correction.

## Switch-cost model (`src/cost/estimator.ts`)
`cost = cacheRead × cache_read + coldInput × cache_write + output × output` (USD/1M, `prices.yaml`). The prefix (what the previous call sent) is warm or cold **as a whole**. Cold on the first call, after idle ≥ cache lifetime, after compaction, or on another model. Pay-back = ⌈extra cost now ÷ saving per later warm call⌉, or never.
- Brief's example: stay 3,000 vs switch 15,000, 5× dearer, pays back after 5 calls [test].
- Our pair: frontier → economy pays back at once; economy → frontier on a warm 60k prefix is 150× dearer and never pays back [test]. So step-ups happen only for quality (STEP-UP-*) or on a cold cache (COLD-CACHE). Within one prompt STAY-CONTINUATION comes first, so in a Harbor task STEP-UP-* never fires (G-021).
- Context size: Pi's reported usage, else Pi's `estimateTokens` (first call), which misses the system prompt and tools: 2,079 estimated, 2,534 reported [obs F23].
- Stay and switch estimates are recorded **before** the call; `npm run audit:traces` checks them against reported usage. They run low on short sessions because NVIDIA caches whole blocks of 2,112 tokens while we price the full prefix as warm [obs F22, `npm run cache:blocks`].
- Assumed: cache lifetimes, minimum cacheable sizes (G-009, G-011).

## What each switch loses (`src/switch.ts`, field `loses`)
- `prompt_cache`: another model cannot read the old cache; the whole prefix is paid cold.
- `thinking_blocks`: Pi drops another model's reasoning blocks [doc]. Cache and reasoning are recorded as separate losses.
- **Possibly the whole conversation:** Gemini 4 Hydrogen refused a history holding another model's tool calls (HTTP 400, missing `thought_signature`) in two sessions [obs F25, G-027].
- `prompt_cache_possible`: same model, new effort; providers say this **can** break caches [doc, not measured].
- After a failed call there is no cache to lose, so the next change is not a switch [obs F10].

## Compaction
Pi's `session_compact` event marks the next call cold (`coldReason: compacted`), since compaction rewrites the prefix [test]. The router never triggers compaction. Gap: **no context-window check** before a step-down (G-018); economy lists 262K tokens on NVIDIA's API, frontier 1M.

## Does a model change take effect at the next LLM call? How tested
Yes. Pi calls `route()` before every request [doc]. In a held-out run the router chose NVIDIA for decision 32 and Google for decision 33, and Google's own API answered 33 [obs F25, `traces/heldout/Best/copier-org__copier-2646.jsonl`]. The audit flags any call answered by a model other than the chosen one: none in 275 held-out decisions.

## Failure handling
FAILOVER by error class (`src/policy/errors.ts`; class read from Pi's error text, which has no HTTP status). 413, 429 and auth rest the model after one error; 5xx and unknown after two (a 503 is retried first). The call moves to a healthy model of the same or a higher tier, else fails loudly [test]. Pi retries 3× at ~2/4/8 s [obs F19]; retries after a failed first call also skip a resting model (bug F18, fixed). **Weak point:** one 429 ended a held-out run that a retry on the same model might have saved, as it did for B on that task (G-027). One key per provider (G-017). Keys: git-ignored `.env`, Pi only in Docker.
