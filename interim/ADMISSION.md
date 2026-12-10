# Admission results

## Current: world v0.3.0 (2026-12-10)

World: `software/copperline-router` **v0.3.0**, hash `sha256:024f03857beca0ac3fb9f71ba53a4ce99c46d3d3d9b01fe24537729701f5fe56`. It adds the `prompt-cache` unit, the KB docs `kb-prompt-cache`, `kb-ownership` and `kb-release-history`, and cache lifetimes on the price sheet. Saved 2026-12-10 after a server dry run of the whole package: every item compiled, and the only warnings (thin persona `grace` in S5) were fixed before saving.
Source: `project_scenario_check_status`, read 2026-12-10. Admission runs six checks and stops at the first failure: schema + lints, oracle 5×, no-op no drift, baselines fail, browser/headless match, leakage.

| Scenario | Version | Checked hash | Finished (UTC) | Result | Report id |
|---|---|---|---|---|---|
| `cache-stopped-hitting` (S1) | 2.2.0 | `sha256:9383796b2758ed6d9fa8d9eaf249c4d8c2b2400c26571e26da89f2f3e0dcf700` | 2026-12-10 05:18 | **admitted**, all 6 checks passed | `01a25e63-677a-74fb-ba3b-c953bd867b7c` |
| `key-that-stayed-behind` (S4) | 1.1.0 | `sha256:cdd725a4f4cc4ed1ede351e75e13e7811398a7aa80336b2d7e9cad2c37966309` | 2026-12-10 05:18 | **admitted**, all 6 checks passed | `01a25e63-7f4e-7052-87b1-ace92d55edd8` |
| `long-prompts-dead-letters` (S5) | 1.1.0 | `sha256:1c35caca1fd5cf15357cb6c5e8106087973626b569c0cf0530e381023f330076` | 2026-12-10 05:21 | **admitted**, all 6 checks passed | `01a25e66-679d-7350-a8c1-30d7eed162a2` |
| `review-on-the-cheap` (S3) | 2.1.0 | `sha256:02ffc07fe766a830fc65de797c87547bc14c115a95a16ba25c67c756bb4a0aea` | 2026-12-10 05:21 | **admitted**, all 6 checks passed | `01a25e66-8148-7128-b779-9fef75e1a869` |
| `routing-doesnt-pay` | 2.1.0 | `sha256:eed75eee2d793b6a32cb42820799d6ef0f95bd1e2292e176b93b27b4fe7d2b90` | 2026-12-10 05:24 | **admitted**, all 6 checks passed | `01a25e69-181d-72c9-88e2-7a5230b76112` |

## How S1 was fixed (2026-12-10)

S1 had failed five times with `symptom_not_in_evidence`: the planted fault left every diagnostic item identical to the fault-free world.
- **Root cause found:** the catalog fault `rate-limit-per-process` acts on a worker's **own** rate limit. The 12-09 versions only scaled the worker (`worker.scale`), which gives it no limit, so the fault had nothing to act on. That made the faulty world identical to the healthy one.
- **Fix:** the scale-out beat became `worker.throttle {component_id: router-dispatch, per_min: 120, replicas: 4}` (four processes, each with its own 120/min limiter). The fix check became `callers_within_rate_limit` on `provider-api`, which reads the shared limit directly instead of a delivery backlog.
- **Verified:** S1 v2.1.0 (world v0.2.0, only this change) was **admitted** at 04:58 UTC, report `01a25e51-3a39-70f0-80aa-a03f74b07f0e`, hash `sha256:f3a24d3f9a8c081b37c674beefa2cbd0c76f74e23d6f81be2a686457e8923ddf`. The oracle's diagnostic evidence now differs between the two worlds. v2.2.0 (above) keeps the beat and adds the hit-rate (`ev-cache-share`), spend-vs-estimate (`ev-spend`) and decision-trace (`ev-decision-trace`) evidence.

## Safety net

The admitted world v0.2.0 files are kept unchanged in `interim/world/v0.2.0/` (world `sha256:edf9ad68…`, S3 `2b95ad57…`, S4 `2c26add8…`, S5 `c7c7c9c8…`, routing `16f50735…`). Only the newest stored version's check counts, so a scenario that failed on v0.3.0 could be restored by re-saving those files and checking again.

---

## History: world v0.2.0 (2026-12-09)

World: `software/copperline-router`, hash `sha256:edf9ad68a25cb86ab1d3603824c0870cf5b1b1c9bcff68fb7f8f422d00a9aa6f` (15 components, compiles, in domain `software`, observed through change-audit).
Source: Sim Hours project status (`project_status`), read 2026-12-09 14:46 UTC. Project checklist: **green, 4 of 3 admitted** (S3, S4, S5, routing-doesnt-pay; updated 15:35 UTC).

Admission runs six checks in order and stops at the first failure: schema + lints, oracle 5×, no-op no drift (a healthy world shows no symptom; the broken world stays broken without action), baselines fail, browser/headless match, leakage.

| Scenario | Title | Checked hash | Finished (UTC) | Result | Report id |
|---|---|---|---|---|---|
| `review-on-the-cheap` (S3) | Review on the cheap | `sha256:2b95ad57c9edc05d5427b28630d517575014bcd35719406dbb4ac42a65c7f14f` | 2026-12-09 11:03 | **admitted**, all 6 checks passed | `01a25a78-9ad5-70a0-8874-f1223e602fd8` |
| `long-prompts-dead-letters` (S5) | Summaries that never came back | `sha256:c7c7c9c8fddcff3bb991399553d9fca1547c7590bbe4c10208622a57c79e129b` | 2026-12-09 12:51 | **admitted**, all 6 checks passed | `01a25adb-99fe-73dd-b74d-a7ea86dc9e51` |
| `routing-doesnt-pay` | Routing doesn't pay | `sha256:16f507350fb3cbbca923d008e5f269720628bb13b3ee51bf5238472c14ee0ad1` | 2026-12-09 13:39 | **admitted**, all 6 checks passed | `01a25b07-e3f0-7364-a1a5-314673c6f718` |
| `cache-stopped-hitting` (S1) | The cache that stopped hitting | `sha256:849af3759828bed94a76b5dad32cc963fed88f3d7fd850be343b87c5030f9b18` | 2026-12-09 14:43 | **failed** at `oracle_5x`: `oracle_did_not_repair` (fix check `deliveries_complete` still fails after the oracle's shared-limiter + redrive actions); later checks skipped | `01a25b42-60df-7599-9057-9590ae03263c` |
| `cache-stopped-hitting` (S1) v2.0.2 | The cache that stopped hitting | `sha256:1bdeb7355d22176574239453482d3e6e25075c5b52ef32fb5a73baf003b97c49` | — | **queued** 14:53 (position 59, job `7f3bcc14-7822-4532-8a66-e161dd6fa45a`) | — |
| `key-that-stayed-behind` (S4) v1.0.2 | The key that stayed behind | `sha256:2c26add86dac0d20621ce976fdbff18766f749dde8a874c06a608124c9584d55` | 2026-12-09 15:10 | **admitted**, all 6 checks passed | `01a25b5a-bb62-76c2-b489-3cad8b821671` |
| `key-that-stayed-behind` (S4) v1.0.1 | The key that stayed behind | `sha256:ba969fca795f12036ecc56d90b80e827af1fb8cbc17fbdb20adab2c33fa268b3` | 2026-12-09 ~15:00 | **failed** `symptom_not_observed` (superseded by v1.0.2) | — |

## Earlier attempts (all superseded)
- 2026-12-09 morning: first versions of S1, S3, S4 (faults on `software/` composed components) failed with `no_symptom_checks` and `sealed_string_in_tool_result`. Fixed by moving the faults to the world's units, which have grader fix checks (plan.md log 12-09 (a)–(c)).

## What the S1 v2.0.1 failure told us, and the v2.0.2 fix
After the oracle's fix, the 10-minute delivery check still failed. Our reading, **not verified**: after the scale-out, 4 dispatch processes × 60/min still offer more than the 120/min key allows, so tasks keep failing after the fix and the backlog never clears in time. If so, the same world would also show the symptom with no fault planted (the tutors' "a fix check must be true in a healthy world" rule), so S1 needs redesigning, not a looser check.

**Corrected reading (14:50).** The oracle's run ends with a `wait` and the fix check is read when it ends (about 15:30 run time), not at 16:30. Under the fault, most of the 1,500-task review sweep goes dead; after `queue-redrive` the backlog drains at a net 36 to 96 per minute, so in the worst case it needs about 42 minutes, more than the 30-minute wait. S5 passed with the same check because its dead backlog (~530) drains in about 15 minutes. **v2.0.2** reduces the sweep to 1,000 tasks (worst-case drain about 28 minutes; Tomás's "about half an hour with one process" still holds), lengthens the oracle wait to 55 minutes (two waits of 30 + 25 minutes, because one wait may be at most 30 minutes), and gives the limiter action a neutral title so the action list does not name the cause. Server dry run: compiles, no warnings.

## Second round (15:00–15:10 UTC)
- **S1 v2.0.2 failed again** (`oracle_did_not_repair`), so the timing reading above was at most part of the cause. The grading reference defines `deliveries_complete` as "every message the store created before now − max_age_min reached the API at least once": some tasks are never even attempted after the shared-limiter fix. **v2.0.3** makes the repair independent of how the limiter behaves: restart dispatch, scale back to one process (60/min, under the 120/min key), shared limiter, redrive. Packed for upload; not yet saved.
- **S4 v1.0.1 failed** `symptom_not_observed`: the fix check already passed when the player was paged. A refused call still "reached the API", so `deliveries_complete` cannot see this fault. The fault was also planted after the 13:10 rotation. **v1.0.2** plants the fault at 13:08, before the rotation, and uses `store_no_dead` (refused tasks die after 3 attempts). Saved, hash `sha256:2c26add86dac0d20621ce976fdbff18766f749dde8a874c06a608124c9584d55`; check queued 15:07 (position 1).

## Final status of S1 (15:31 UTC): not admitted
- v2.0.3 (repair: restart, scale to one process, shared limiter, redrive) and v2.0.5 (diagnostic evidence switched to time series from 11:00/13:00 of dispatch throughput, provider calls and queue depth, all read by the oracle) both failed `symptom_not_in_evidence`: the planted `rate-limit-per-process` fault changes no evidence compared with the fault-free world. Last report `01a25b6e-87cc-7712-8600-20e514c3561a`, hash `sha256:4c6e705e77ed8f4f120e6a595a3292d4e0d29eaca6c71b25678f8875a29a3b1e`.
- Our reading: in this world the healthy dispatch behaves like the faulty one, so no surface can show the fault; S1 would need a different mechanism. Stopped there: rows are averaged over admitted scenarios only, and 4 are admitted.
- v2.0.6 (15:46 UTC) added the dispatch loop's own health view (`worker.health`, authoring guide §8.2) to the diagnostic evidence; it also failed `symptom_not_in_evidence` (report `01a25b7b-ab3d-71b9-86d6-623857669a0e`, hash `sha256:3ead15137024760ec36c24f49abc3412c2f5fe0114cca6ff825e053c9513a727`). With the health view, the log and three time series all identical to the fault-free world, the planted fault has no observable effect in this world. S1 is closed.
