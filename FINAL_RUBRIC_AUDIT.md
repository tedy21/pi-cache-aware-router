# Final rubric audit (2026-12-11, commit after `aefe858`)

Scored against the 1 / 3 / 5 definitions in the Final rubric PDF (`docs/brief/…Final_ Codebase Submission and Rubric.pdf`). Weights: the assignment page shows Switch economics 15, Policy and engines 15, Context integrity 10, Results integrity 25, Calibrated claims and predictions 25, Explanation 10. The PDF splits them differently (Results 20, Failure prediction 10, Calibrated claims 15, Ownership 5). Both put about half the grade on results, failures and claims, and all of those need held-out runs.

**Bottom line: the router is built and tested, but nothing has run against a real provider.** There are no provider keys (KNOWN_GAPS G-001), so there are no Harbor runs, no `runs/`, no `traces/` from Best, and no RESULTS.md, FAILURES.md, CLAIMS.md or MEMO.md. Gate from the PDF: *"A RESULTS.md that misses a held-out id or one of A, B and Best … scores 1 on Results integrity."* **Today the expected score is 1 on every run-based row, whatever the code quality.**

| Row | Weight | Expected today | Main evidence | Main gap | Ceiling after runs |
|---|---|---|---|---|---|
| Switch economics | 15 | 1–3 | Stay + switch estimates in every record, computed before the call (`src/cost/estimator.ts`, `test/estimator.test.ts`: brief's 5× / 5 calls, our pair's 150× and instant step-down pay-back); first-call estimate now follows prefix size (F8 fix); `npm run audit:traces` compares estimate with reported usage | No reported usage yet: "estimates hold against reported usage" cannot be shown. First-call estimate may be ~25× low (F13, G-019). Cache lifetimes assumed (G-009) | 5 if drift is measured and explained |
| Policy and engines | 15 | 3, maybe 5 | Two engines behind one interface, swapped by one line (F12); floors applied after advice in `decide()`; injection test; one test per rule id (16); POLICY.md now exists and `test/policy-doc.test.ts` ties version, rule ids, every setting and every model to the code (mutation-checked) | "Explain each rule from your traces": real traces only show START, OFF, COLD-CACHE so far. Logistic weights are an untrained prior (G-016) | 5 |
| Context integrity | 10 | 1–3 | No request rewriting; `loses` (prompt_cache, thinking_blocks, prompt_cache_possible) in every record; compaction = cache reset (tested); no switch mid-turn or on retry unless FAILOVER/floor (tested) | **No sub-task routing (T24)**, and the "3" row starts with "Sub-task specs exist". No context-window check (G-018). Switch points not yet seen in a real trace with a successful call | 3 without T24; 5 needs T24 + a traced switch |
| Results integrity | 25 | **1 (gate)** | HELDOUT.md saved unchanged (sha256 `67df8cfe…`, not yet committed); trace audit flags duplicate/missing seq, chosen ≠ dispatched on completed calls, policy-hash mismatch | No runs, no RESULTS.md, no results script (T28) | 5 only with every cell from real runs |
| Calibrated claims + predictions | 25 | **1** | PREDICTIONS.md unchanged since interim except a 2-line status note (checked: `git diff` vs the `interim` tag); KNOWN_GAPS has 20 rows; FINAL_CLAIMS_AUDIT.md classifies the claims | No CLAIMS.md, no FAILURES.md, no Brier score | 3–5 |
| Explanation | 10 | 1 | `/route` explains decisions in plain words; receipts written (container test 12/12); DESIGN.md written | No MEMO.md; drawn decision records must come from Best traces that do not exist | 5 |

## Defects found in this audit, and what was done

| # | Defect | Row | Fix | Verified by |
|---|---|---|---|---|
| D1 | First-call estimate counted the prompt as **0 tokens** (F8): an estimate that does not follow prefix size scores 1 | Switch economics | `route()` falls back to Pi's own `estimateTokens` over the request; `contextTokensSource` + `shapeSource.newInputTokens: "estimated_context_minus_prefix"` record where the number came from | `test/session.test.ts` (33,000-token first call priced at $0.0825, not $0); container: 1,309 tokens, labelled |
| D2 | Nothing compared estimates with reported usage, or the chosen model with the one that answered | Switch economics, Results | `src/trace/audit.ts` + `npm run audit:traces`: duplicate/missing seq, chosen ≠ dispatched (error on completed calls, F4 note on rejected routes), policy-hash mismatch, per-call estimate vs reported tokens and reference USD | `test/audit.test.ts` (5 tests, defects injected into real session output); run on the real container traces: found the logistic test run's different policy hash (correct) |
| D3 | **POLICY.md did not exist** (required deliverable 2), so no rule could be checked against it | Policy | POLICY.md 1.1.1 written for a non-engineer; `test/policy-doc.test.ts` checks version, rule-id set, every setting value, every model | Mutation: changing `COOLDOWN.turns` in policy.yaml fails the test |
| D4 | policy.yaml comments promised behaviour the code does not have: CEILING-TASK "the engineer is told" (no message exists); LATENCY-TARGET "median call time" (each call is compared, no median) | Policy | Comments corrected, version 1.1.1 (no setting changed); POLICY.md states both plainly | `test/policy.test.ts`, `test/policy-doc.test.ts` |
| D5 | docs/ARCHITECTURE.md describes unbuilt features as the design (per-error 413/429/503 actions, `reason: health:*`, key aliases, `scripts/replay`) | Claims | Status banner: planning document, superseded by DESIGN.md, unbuilt parts listed | read |
| D6 | **DESIGN.md did not exist** (required deliverable 3) | Explanation, Context | Written (about 2 pages) with [obs]/[doc]/[test]/[not built] labels on every point | read |
| D7 | Undisclosed gaps: no context-window check, F13 first-call estimate, unbuilt T24/T21b/replay | All (gap cap at 3) | KNOWN_GAPS G-018, G-019, G-020 | read |

## Checked and found sound
- T17 example: switch 5× dearer, pays back after 5 calls: `test/estimator.test.ts` lines 44–59.
- "~150×" step-up: `test/estimator.test.ts` "our real pair", from the real `prices.yaml`. **Qualifier:** it is for a warm 60k prefix with no new input or output; real calls add output, so the ratio is lower. It also rests on cache prices labelled `catalog`/`assume`.
- No engine advice can go below FLOOR-SENSITIVE: floors are checked inside `decide()` after the advice, in every branch including OFF/PIN and mid-turn (`test/decide.test.ts`, `test/rules-engine.test.ts` injection, `test/route-command.test.ts` pin below floor).
- Selecting `engine: logistic` no longer fails: it is built, but its weights are a labelled prior, **not trained** (the prompt that requested this audit described an older state).
- PREDICTIONS.md: **not edited**. The rubric reads it "as committed at the interim", and it is scored by Brier against FAILURES.md. Changing it now would be rewriting predictions after the fact.

## Remaining blockers (none can be fixed by code alone)
1. **Provider keys** (G-001). Without them nothing below can happen.
2. Harbor with the plugin (T22), then A, B and Best on all 5 held-out ids (T27) under a frozen policy with HELDOUT.md committed first (T26). Plan §11: about 20 min per task-config, 15 runs.
3. From the runs: `scripts/results.ts` → RESULTS.md that fails on a missing cell (T28); FAILURES.md scored against PREDICTIONS.md with the Brier score (T29); CLAIMS.md and MEMO.md written last, from results only.
