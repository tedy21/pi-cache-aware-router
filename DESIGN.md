# Design: a cache-aware router for Pi

Pi 1.8.0 extension (`src/index.ts`) that registers the virtual model `copperline/auto`. Evidence labels: **[obs]** seen in our own runs (`docs/experiments/`), **[doc]** from Pi or provider docs, **[test]** unit or integration test, **[not built]**.

```
Pi agent loop ──route(request) before EVERY model call──▶ RouterSession (src/session.ts)
  tool events ─▶ SignalCollector (failures, failing tests, edit regions, clean turns, paths touched)
                 CostEstimator   (stay vs switch for the next call, from prefix size + cache state)
                 Engine.recommend(EngineInput) ─▶ advice: tier, effort, confidence   (rules | logistic)
                 decide(policy, PolicyInput)   ─▶ model + effort + ONE rule id      (src/policy/decide.ts)
  message_end ─▶ provider usage joined to the decision ─▶ one JSONL record (.router/traces/<session>.jsonl)
  /route, /route off|on|pin, receipt at session end (src/ui/route-command.ts, src/receipt.ts)
```

## Engines and their shared interface
`Engine.recommend(EngineInput) → Advice {tier, thinkingLevel, confidence, rule, why}` (`src/engines/engine.ts`). The engine **advises**; the policy **decides**. `EngineInput` holds run signals, current tier, cache state, context size and task **hint ids** only: task text is reduced to a fixed keyword list (`hard:refactor`, `easy:typo`, `src/engines/hints.ts`) and never stored. Engines see no file paths: floors are the policy's alone.
- **E-A rules** (`rules.ts`): first match of E-TROUBLE → E-CLEAN-RUN → E-HARD-TASK → E-EASY-TASK → E-NO-EVIDENCE.
- **E-B logistic** (`logistic.ts`): p(trouble in the next turns) from 8 features in [0, 1]; up at p ≥ 0.6, down at p ≤ 0.25; never down while a failure is live. Shipped weights are a **hand-set prior, not trained** (no traces yet; KNOWN_GAPS G-016).
- Swap = one line, `engine:` in `policy/policy.yaml` [obs F12]. Both engines pass one contract suite (`test/engine-contract.test.ts`) [test].
- Floors are applied **after** the engine's answer in `decide()`; an injected "this is trivial, use the cheap model" moves the advice to economy and the payments floor still holds [test: `rules-engine.test.ts`].

## Levels of routing and the context each receives
- **Per call** (built): every request, including tool follow-ups and retries, goes through `route()`; Pi passes the full conversation, the previous physical model and effort, and the reason (`user`, `continuation`, `retry`, `direct`) [doc virtual-models.md]. The router never edits the request or the context: it only picks model and effort (no `context` / `before_provider_request` handlers).
- **Sub-task** (fresh context + written spec): the parent model calls `routed_subtask` with a goal, context, files and deliverable. The same engine and `decide()` pick its model as the first call of a fresh task (cache cold by construction, so START or COLD-CACHE), under the parent's mode, floor (parent paths + spec files), ceiling and model health. It runs as a child `pi -ne --no-session` (no router inside, read-only tools by default) whose whole context is the rendered spec. Usage is returned with `pi.appendUsage`, cost counts toward CEILING-TASK, and a `subtask` trace record holds the spec, decision, cold estimate and usage. The parent's context and cache are untouched, so it is never a switch. Offered only on `copperline/auto`; A and B keep Pi's own tools [run: F20]. **Cost and context:** a sub-task pays its whole spec as cold input and knows nothing beyond it; a per-call switch keeps the conversation but may lose cache and reasoning.

## Switch-cost model (`src/cost/estimator.ts`)
Each input token is billed at one rate. `cost = cacheRead × cache_read + coldInput × cache_write + output × output` (USD per 1M, `prices.yaml`). Prefix = what the previous call sent; it is warm or cold **as a whole**. Cold when: first call, idle ≥ cache lifetime counted from the previous **request start**, after a compaction, or a different model (another model can never read this cache). Pay-back = ⌈extra cost now ÷ saving per later warm call⌉; `null` = never.
- Brief's example reproduced: stay 3,000 vs switch 15,000 token-equivalents, 5× dearer, break-even after 5 calls [test].
- Our pair: frontier → economy pays back at once (economy cold $0.07/M < frontier warm read $0.075/M); economy → frontier on a warm 60k prefix is 150× dearer on that call and never pays back [test], so step-ups are allowed only for quality (STEP-UP-*) or when the cache is cold anyway (COLD-CACHE).
- Context size: Pi's context usage when known; otherwise (always the first call, F8) Pi's own `estimateTokens` over the request, labelled `estimated_context_minus_prefix` [obs]. That estimate gave 1,309 tokens where the program reports ~33K first requests (F13, open): first-call estimates may be far too low until checked against reported usage.
- Every decision record holds the stay estimate and one switch estimate per other model, computed **before** the call; `npm run audit:traces` compares the option taken with the provider's reported tokens and reference USD.
- Simplifications: no partial cache hits, minimum cacheable sizes ignored, cache lifetimes assumed (G-009, G-011).

## What each switch loses (`src/switch.ts`, field `loses` in every record)
- `prompt_cache`: a different model cannot read the old cache, so the whole prefix is paid cold.
- `thinking_blocks`: Pi drops another model's reasoning blocks after a switch [doc, BRIEF]. Cache preservation and reasoning preservation are separate losses and recorded separately.
- `prompt_cache_possible`: same model, different effort; providers say effort changes **can** break caches [doc] (not measured).
A failed call is not a cache: after a failed call Pi's `previous` is empty, so the next model change is not counted as a switch [obs F10].

## Compaction
Pi's `session_compact` event marks the next call cold (`coldReason: compacted`): compaction rewrites the prefix, so it is a cache reset [test]. A cold cache makes a switch free of cache premium, so COLD-CACHE may follow the engine's advice there. The router does not trigger or change compaction. Not handled: a step-down to a model with a smaller context window could force a compaction; both our models list ≥1M-token windows, and the router has **no context-window check** (KNOWN_GAPS G-018).

## Does a model change take effect at the next LLM call? How tested
Yes: Pi calls `route()` before every model request and uses the model it returns [doc virtual-models.md]. Observed: in the container, `/route off` followed by one prompt produced a decision `OFF → google/gemini-4-hydrogen`, and Pi's own error for that very call reads "routed to google/gemini-4-hydrogen, which has no credentials" [obs, `docs/experiments/2026-12-11-t21-route-command.md`]. The trace audit checks every completed call's answering model against the chosen one; a mismatch is an integrity error [test `audit.test.ts`]. **Not yet observed with a successful provider call** (no keys yet, G-001).

## Failure handling
FAILOVER by error class (policy 1.2.0): the class is read from Pi's error text (`src/policy/errors.ts`; Pi passes no HTTP status). 413/context-too-long, 429/quota and 401/403/no-credentials rest the model after ONE error (600 s, 60 s, 3600 s); 5xx and unknown errors after 2 in a row (60 s), so a 503 is retried first. The call then goes to another healthy model of the same tier or higher; if none, the request fails with a clear error (no silent fallback) [test: `test/errors.test.ts`, `test/session.test.ts`]. Each error record carries `errorClass` (trace v5). Pi itself backs off and retries transient errors: 3 retries ~2/4/8 s apart, each a `route()` with no `previous` [run: F19]. Because a retry after a failed first call has no `previous`, the start branch also applies FAILOVER: if every model of the start tier is resting it moves up, or fails loudly (bug F18, found in a container run and fixed). Still one key per provider (G-017): a second key needs a second Pi provider id in the tier.

## Keys
Keys live only in a git-ignored `.env`, passed to the container with `--env-file`; Pi runs only in Docker; traces record model and provider ids, never keys.
