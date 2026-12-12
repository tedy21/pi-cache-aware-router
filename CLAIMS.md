# Claims and evidence

Confidence: **high** = checked directly in the files named; **medium** = seen, but few cases; **low** = one case or an inference. "Held-out" means the 15 runs in `runs/heldout/`: five tasks, one run each for A, B and Best, policy 1.3.0.

## What we do not claim

- **That routing saves money.** We paid $0 everywhere, and configuration A was cut off by Google's daily limit after 7 completed calls over five tasks. There is no valid baseline to save against.
- **That routing keeps or improves task success.** Best passed 1 of 5 and A and B passed none, but all five A runs and two B runs ended on provider errors. On the task Best passed, A completed 0 calls and B completed 4.
- **That the router earned that pass.** Best used the cheapest model on every call of it and made no switch.
- **That the predictions were well calibrated.** See the last row of the second table.

## Claims from the held-out runs

| # | Claim | Confidence | Evidence | Where it stops |
|---|---|---|---|---|
| 1 | Best passed 1 of 5 held-out tasks, A 0 of 5, B 0 of 5 | High | `RESULTS.md`, `runs/heldout/*/*/*/harbor-result.json` | One run per cell; says nothing about which is better |
| 2 | In these runs the router behaved like configuration B: 274 of 275 decisions chose the cheapest model | High | `traces/heldout/Best/` | Single-prompt tasks. The step-up rules cannot fire there (G-021) |
| 3 | A failover ended one Best run: after one 429 the router switched to Gemini, which refused the conversation. B got the same 429 on that task and continued | High that it happened; medium that it would again | `traces/heldout/Best/copier-org__copier-2646.jsonl` decisions 32 and 33; `runs/heldout/B/copier-org__copier-2646/` | The same refusal came back in a second session (`traces/demo/01a26b7c-a16b-77af-89c8-e028e06f6fa1.jsonl`, decision 5). Two cases, one model pair (G-027) |
| 4 | A model change takes effect at the next LLM call | High | Same file: decision 32 went to NVIDIA, 33 to Google, and Google answered it | The answer was a refusal; no successful switch has been seen |
| 5 | Stay estimates were off by a median of 12.2% against reported usage over 273 calls: 22% on calls 1 to 20, 11% on calls 21 to 60, 6% after that | High for staying on NVIDIA | `npm run audit:traces -- traces/heldout/Best` | Not tested for any switch, or for Google. Expected output is a guess (the previous answer's length) |
| 6 | The estimates run low mainly because NVIDIA counts cached tokens in whole blocks of 2,112: true of all 1,010 calls we hold, and the block rule gives the exact figure on 975 of 988 follow-up calls | High for this model and route | `npm run cache:blocks`, finding F22 | Inferred from usage figures; we found no NVIDIA documentation of it |
| 7 | Google's free tier allows 20 Hydrogen requests a day, which its rate-limit page did not state when we read it on 2026-12-09 | High for our project | Error body in `runs/heldout/A/copier-org__copier-2646/*/pi-session.jsonl`, finding F21 | One project, one day |
| 8 | The Brier score is 0.0945: S1 (a rate limit) happened, the other four predicted events did not | High for the arithmetic, low as a sign of skill | `FAILURES.md` | S1 met its Test in a demonstration session, not in a held-out run; without that session the score would be 0.0545. The failure that did end a run was not predicted |

## Claims about the code (tests and container checks; not held-out results)

| # | Claim | Confidence | Evidence | Where it stops |
|---|---|---|---|---|
| 9 | An engine's answer cannot take a task below a policy floor, whatever the task text says | High | `src/policy/decide.ts`; injection test in `test/rules-engine.test.ts` | No held-out task touched `payments/` or `auth/`, so no floor fired in a real run |
| 10 | Two engines share one interface and swap by one line of the policy file | High | `test/engine-contract.test.ts`; `docs/experiments/2026-12-11-t23-logistic-engine.md` | `logistic` has hand-set weights and never ran against a provider (G-016, G-024) |
| 11 | With our prices, frontier to economy pays back at once and economy to frontier never does (about 150 times dearer on a warm 60,000-token prefix) | High for the arithmetic | `test/estimator.test.ts` | List prices and assumed cache prices (G-025) |
| 12 | Every rule in `POLICY.md` has code behind it | High | `test/policy-doc.test.ts`, `test/decide.test.ts` (one test per rule id) | Only START, STAY-CONTINUATION and FAILOVER fired in the held-out runs |
| 13 | `/route`, `/route off`, `/route pin` and the receipt work | High | `docs/experiments/2026-12-11-t21-route-command.md`; receipts in `runs/heldout/Best/` | The commands were tried in a container without provider keys |
| 14 | Sub-tasks get a fresh context holding only a written spec, and their usage is added to the parent | High that it works; nothing on whether it helps | `traces/demo/01a26b7c-a16b-77af-89c8-e028e06f6fa1.jsonl` (one completed sub-task with a real provider); `test/subtask.test.ts` | The prompt asked for the sub-task, and its answer was poor. None in the held-out runs (G-020) |
| 15 | A compaction is treated as a cache reset | Medium | `test/session.test.ts` | No compaction happened in the Best runs, and five attempts to show one failed (F27) |

**Weakest claim:** number 3, as a general statement. It rests on two refusals with one pair of models.
