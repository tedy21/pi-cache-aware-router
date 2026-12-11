## Failures with no decision record (hand-written)

These happened before Pi started or outside the router, so no decision record shows them. Each points to the log that does. None matches a prediction: every Test above is a condition on decision records.

| Date | What failed | Where it shows | Effect |
|---|---|---|---|
| 2026-12-11 | Harbor agent install: cloning nvm from GitHub reset mid-transfer ("Connection reset by peer"), so Pi was never installed | `docs/experiments/2026-12-12-t22-harbor-plugin.md` (job `t22-plugin-smoke`, re-run) | Trial lost; no router code ran |
| 2026-12-11 | **Router bug (F18):** when a task's FIRST call failed, Pi's retries came with no `previous` (F10), so the policy's start branch kept choosing the economy model while it was resting after errors (`coolingDown` listed it, `chosen` was still it) | `traces/container/01a26715-c804-7102-966a-cbe66a220303.jsonl` seq 3-4 | Fixed: the start branch now moves up a tier when every model of its tier is resting, or fails loudly (`src/policy/decide.ts`; regression test "F18" in `test/session.test.ts`). After the fix: `traces/container/01a26718-5f98-759f-a9c8-57d697666f69.jsonl` seq 3 = FAILOVER to frontier |
| 2026-12-11 | Harbor `AgentSetupTimeoutError` after 360 s: installing nvm, Node 22 and Pi 1.8.0 took longer on a slow network | same document (job `t22-plugin-smoke-2`) | Trial lost; fixed with `--agent-setup-timeout-multiplier 4` in `scripts/harbor-run.sh` |

**The `auth` error records above were caused by missing provider keys** (no `.env` this week, KNOWN_GAPS G-001). They show the router failing loudly, with no silent fallback. They say nothing about how models behave on the tasks. **The `other` records (connection errors) come from deliberate network-off container runs** (dummy keys, `docker run --network none`) used to test that sub-task tools are offered only on `copperline/auto` and to reproduce F18.

**Read the Brier score with this in mind.** No call in these records reached a provider. So every "0" above means the event could not happen yet, not that the risk was avoided: a rate limit (S1), a refused key that had worked (S4), a request too large (S5) and a lost cache hit (`routing-doesnt-pay`) all need real provider calls. The score is regenerated from the keyed tuning and held-out runs once they exist (plan T27 → `npm run failures`). Until then it shows only that the Tests run on our traces, not how well the predictions were calibrated.
