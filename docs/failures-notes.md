## Failures with no decision record (hand-written)

These happened before Pi started or outside the router, so no decision record shows them. Each points to the log that does. None matches a prediction: every Test above is a condition on decision records.

| Date | What failed | Where it shows | Effect |
|---|---|---|---|
| 2026-12-11 | Harbor agent install: cloning nvm from GitHub reset mid-transfer ("Connection reset by peer"), so Pi was never installed | `docs/experiments/2026-12-12-t22-harbor-plugin.md` (job `t22-plugin-smoke`, re-run) | Trial lost; no router code ran |
| 2026-12-11 | **Router bug (F18):** when a task's FIRST call failed, Pi's retries came with no `previous` (F10), so the policy's start branch kept choosing the economy model while it was resting after errors (`coolingDown` listed it, `chosen` was still it) | `traces/container/01a26715-c804-7102-966a-cbe66a220303.jsonl` seq 3-4 | Fixed: the start branch now moves up a tier when every model of its tier is resting, or fails loudly (`src/policy/decide.ts`; regression test "F18" in `test/session.test.ts`). After the fix: `traces/container/01a26718-5f98-759f-a9c8-57d697666f69.jsonl` seq 3 = FAILOVER to frontier |
| 2026-12-11 | Harbor `AgentSetupTimeoutError` after 360 s: installing nvm, Node 22 and Pi 1.8.0 took longer on a slow network | same document (job `t22-plugin-smoke-2`) | Trial lost; fixed with `--agent-setup-timeout-multiplier 4` in `scripts/harbor-run.sh` |
| 2026-12-12 | Configuration A (not the router) lost its Google access: HTTP 429, free-tier limit of 20 requests a day, and one run of 503 "high demand" | `runs/heldout/A/*/*/pi-session.jsonl`, `docs/experiments/2026-12-12-provider-runs.md` (F21) | A's runs stopped early. These errors are in pinned sessions, not in `copperline/auto` sessions, so they are outside the predictions' scope and do not count for S1 |
| 2026-12-12 | **Policy weakness (F24):** no step-up rule can fire inside a single-prompt run, because STAY-CONTINUATION is checked first | `runs/tune/Best/BerriAI__litellm-14715/20261212T135428Z/copperline-traces/`, KNOWN_GAPS G-021 | The router stays on the cheap model when it gets stuck. Not fixed: the policy was frozen |
| 2026-12-12 | Tuning run of configuration B was killed (exit 137) after 244 completed calls | `runs/tune/B/BerriAI__litellm-14715/20261212T152536Z/` | No verifier reward. Not a router failure: B does not use the router |
| 2026-12-12 | Configuration B, `olofk__fusesoc-776_interface`, first attempt: npm timed out (`ETIMEDOUT`) while installing Pi | `runs/heldout/B/olofk__fusesoc-776_interface/20261212T175200Z/harbor-result.json` | Pi never ran, so the attempt is not a result. It was repeated once; RESULTS.md lists the skipped attempt |
| 2026-12-12 | Demonstration session: the machine lost its network; both providers timed out, then the router had no healthy model and refused to route (`route_failed`) | `traces/demo/01a26b79-aeb7-7061-a456-9302548d22e6.jsonl` | Working as designed: it fails loudly. Not a provider fault |
| 2026-12-12 | Two compaction demonstrations: an NVIDIA 429, then Google's daily quota, left no healthy model. The next prompt and Pi's own compaction request were refused at once (`route_failed`), although the NVIDIA rest lasts only 60 seconds | `traces/demo/01a26b85-b93b-71a2-b6fe-7d4adce49269.jsonl`, `traces/demo/01a26b89-b31f-7008-9e4c-4ff1a9652428.jsonl` | Fails loudly as designed, but harsh: an engineer would have to wait and ask again (G-027) |

**About the error classes above.** The `auth` records come from runs made before any provider key existed. The connection errors (`getaddrinfo`) come from deliberate network-off container runs with dummy keys (`traces/induced.json`). Neither says anything about how models behave on tasks.

## The failure that matters most: a failover that could not work

In `runs/heldout/Best/copier-org__copier-2646/` the router ended a run that configuration B survived.

1. Decision 32: NVIDIA answered 429 "Too Many Requests". The policy rests a model after one 429.
2. Decision 33: Pi retried. FAILOVER moved the conversation to `google/gemini-4-hydrogen`, 21 thousand tokens in, recorded as losing `prompt_cache` and `thinking_blocks`.
3. Google refused it with HTTP 400: *"Function call is missing a thought_signature in functionCall parts."* The earlier tool calls were written by another model and carry no Gemini signature. The run ended there and the task failed.

Configuration B met the same 429 twice on the same task, was retried on the same model by Pi, and carried on to the end (it also failed the task). Retrying is no cure either: B later lost two other runs (`olofk`, `sigma67`) to 429s that outlasted Pi's retries. **So on this task the router did worse than no router.** Two things were wrong: one 429 is too little to leave a model for, and on this pair a mid-conversation switch to Gemini 4 Hydrogen is probably never accepted once the other model has called a tool (the same refusal came back in a later demonstration, `traces/demo/01a26b7c-a16b-77af-89c8-e028e06f6fa1.jsonl` decision 5). It is recorded as KNOWN_GAPS G-027. Nothing was fixed or re-run: the original run stands.

## Why the predictions came out as they did

| Prediction | p | What happened |
|---|---|---|
| S1 rate limit | 0.40 | **Happened.** In the demonstration session `traces/demo/01a26b7c…` an NVIDIA 429 (decision 4) and then a Google 429 (decision 6) came within 60 seconds of another router session's last record, which is what the Test asks for. The sessions ran one after the other, not in parallel, so the cause was low provider limits more than the parallel load we had described. The held-out run on `copier-2646` was a closer match to that mechanism (a 429 while a configuration B session shared the key), but pinned B sessions write no decision records, so it does not meet the Test. With the held-out and tuning runs alone S1 would score 0 and the Brier score would be 0.0545 |
| S3 renamed key | 0.10 | Did not happen. The loader rejects unknown and missing keys, so a renamed key stops the router instead of falling back to a default |
| S4 key refused after it worked | 0.10 | Did not happen. No key was rotated during the runs |
| S5 request too large | 0.30 | Did not happen. Sessions stayed far below both context windows. We had expected first requests of about 33,000 tokens; they were about 2,500 |
| routing-doesnt-pay | 0.05 | Cache misses on a warm session did occur, but no configuration key was renamed, so part (b) fails |

**What we did not predict:** the failure that ended a run, a provider refusing another model's tool calls after a switch. None of the five scenarios covers it. S1 named the trigger (a rate limit) but not what our own failover would then do. The low Brier score mostly reflects four rare events that stayed rare.
