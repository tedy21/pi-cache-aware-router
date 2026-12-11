# Claims audit (2026-12-11)

Each important claim in the repository, with its evidence class:
- **Documented**: a provider or Pi document says it.
- **Observed**: we saw it in our own run (`docs/experiments/`).
- **Tested**: a unit or integration test checks our code does it (it does not prove provider behaviour).
- **Inferred**: engineering judgement, not checked.
- **Synthetic**: Sim Hours world material (fictional Copperline), not our router.
- **Planned**: not built.

No claim below rests on a provider call that succeeded: we have none yet (no keys).

| # | Claim | Where | Class | Evidence | Confidence / limit | Correction made |
|---|---|---|---|---|---|---|
| C1 | Pi calls `route()` before every model request, so a model change takes effect at the next call | DESIGN.md | Documented + Observed | Pi docs virtual-models.md; container: `/route off` then the next call routed to Hydrogen and Pi's error names it (T21 experiment) | High for routing; not yet seen with a successful provider call | none |
| C2 | Floors cannot be lowered by task text | POLICY.md, DESIGN.md | Tested | `rules-engine.test.ts` injection test, `decide.test.ts`, `route-command.test.ts` | High for our code; the floor word-match over-matches shell words (G-012) | none |
| C3 | Two engines swap by one policy line | DESIGN.md, README | Observed + Tested | F12 (container); `engine-contract.test.ts` | High | none |
| C4 | The logistic engine is trained | none | — | — | **False today**: weights are a hand-set prior; labelled `prior` in the file and in every decision's `why` | stated in DESIGN, README, KNOWN_GAPS G-016 |
| C5 | Switching is 5× dearer and pays back after 5 calls (brief example) | DESIGN.md | Tested | `estimator.test.ts` | High (pure arithmetic) | none |
| C6 | A step-up from economy to frontier is ~150× dearer on the next call | POLICY.md, DESIGN.md, plan | Tested (arithmetic) on Inferred prices | `estimator.test.ts`, `prices.yaml` | **Qualified**: warm 60k prefix, no new input/output; cache_read is a Pi-catalog figure and cache_write an assumption | qualifier added in FINAL_RUBRIC_AUDIT and DESIGN |
| C7 | A step-down from frontier to economy pays back at once | POLICY.md | Tested on Inferred prices | `estimator.test.ts` | Same price caveat as C6 | none |
| C8 | Cache lifetime is 300 s for both models | prices.yaml | Inferred | `evidence: assume` | Low; no published TTL found (G-009) | already labelled |
| C9 | Actual spend is $0 | POLICY.md, ARCHITECTURE | Documented (free tiers) | provider pricing pages; tutor guide reports $0 | Medium until our own runs show it | none |
| C10 | Price gap 21.4× input / 37.5× output | POLICY.md | Documented | prices.yaml sources, checked 2026-12-09 | Medium: reference price for B is the dearest OpenRouter host | none |
| C11 | First-call estimate follows prefix size | DESIGN.md | Observed (label) + Tested | container 1,309 tokens `pi_estimate_tokens`; `session.test.ts` | **Low on size**: the program reports ~33K first requests (F13, G-019) | stated in DESIGN and G-019 |
| C12 | Compaction is treated as a cache reset | DESIGN.md | Tested | `session.test.ts`, `estimator.test.ts` | High for our code; Pi emitting `session_compact` not yet observed | none |
| C13 | Pi drops another model's thinking blocks after a switch | DESIGN.md, `switch.ts` | Documented | BRIEF, SOURCES M25 | Medium (not observed by us) | none |
| C14 | Effort changes can break caches | DESIGN.md | Documented | SOURCES M12–M14 ("can") | Medium; recorded only as `prompt_cache_possible` | none |
| C15 | After a failed call Pi's `previous` is empty, so the next change is not a switch | DESIGN.md | Observed | F10 | High for Pi 1.8.0 | none |
| C16 | 413/429/503 are handled differently (switch provider / next key / retry) | ARCHITECTURE.md §2 | **Partly built (12-12)** | `test/errors.test.ts`, `test/session.test.ts` [test, not run] | Error classes built (policy 1.2.0): 413/429/auth rest after 1 error, 5xx after 2. Not built: several keys per provider. Not seen with a real provider error | G-017 updated |
| C17 | Decisions can be replayed by `scripts/replay` | ARCHITECTURE.md §4, plan R8 | **Planned** | records carry inputs + `policy.state` | Not built | banner; G-020 |
| C18 | CEILING-TASK tells the engineer | policy.yaml 1.1.0 comment | **False** | no message in the code | — | comment fixed (1.1.1); POLICY.md says "seen in /route, receipt, log" |
| C19 | LATENCY-TARGET uses a median | policy.yaml setting name | **False** | `trackers.ts` compares each call | — | comment fixed; POLICY.md explains |
| C20 | The receipt's pinned-A figure is what A would cost | receipt | Inferred, labelled | `receipt.ts`: this task's tokens repriced at A's prices | Labelled `estimate` with its method; not a measurement (G-015) | none |
| C21 | Sim Hours scenarios S1, S3, S4, S5, routing-doesnt-pay were admitted | interim/ADMISSION.md | Observed (platform reports) about **Synthetic** worlds | admission report ids | High that they were admitted; they are fictional Copperline faults, **not** evidence about our router | none (PREDICTIONS.md already separates scenario from our runs) |
| C22 | Tutor tests: Hydrogen + Nemotron 3 Ultra finished a smoke task at $0; Lightning got an invoice total wrong | docs/brief/free-api-keys.md, plan | Documented (program guide), **not ours** | the guide, 8 Dec 2026 | Cite as the guide, never as our run | labelled at the top of the saved copy |

## PREDICTIONS.md
Not changed (rubric: read as committed at the interim; Brier-scored against FAILURES.md). Each row already has an event, a probability, a test on our traces, and reasons for and against. Observations since the interim, to use when writing FAILURES.md, **not** to change p:
- S5 (request too large, p 0.30): no context-window check exists (G-018), but both models have ≥1M windows. The program's guide lists 413 as a common free-tier error.
- S1 (429 under parallel sessions, p 0.40): still no limiter; FAILOVER treats 429 like any error (G-017).
- S3 (renamed policy key read as a default, p 0.10): the loader rejects unknown keys and missing keys (T16 tests), so this path is closed in code.
- S4 (key refused after it worked, p 0.10): no new evidence.
