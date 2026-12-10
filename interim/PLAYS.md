# PLAYS: who has played each scenario, and what that shows

Updated 2026-12-10. This file records only plays that actually happened. Where nothing happened, it says so.

## What play evidence exists

| Kind of play | Who / what | Available to us? | Status |
|---|---|---|---|
| **Admission oracle** | The engine replays each scenario's sealed `oracle` actions 5 times and checks the fix | Yes, automatic in every Check | Ran for all 5 scenarios (see ADMISSION.md) |
| **Admission baselines** | The engine runs its baseline players; the check passes only if they **fail** to solve the scenario | Yes, automatic | Ran for all 5 scenarios |
| **Required baseline agent** (`player.agent` in the assignment) | — | **No.** The assignment's `player.agent` is `null`, so no baseline-agent play is scheduled and no play signals are produced for this project. | Not run |
| **Self-play over MCP** (me, Claude, through the `run_*` tools) | — | **No.** `play_catalogue` lists no playable scenario for this account, and `quality_rubric` / `quality_review_request` are not granted here. `attempt_start` was not called: it starts a graded attempt and could use up the final submission. | Not run |
| **Human play in the browser** (the trainee) | — | Yes, from the Sim Hours project page | **Not yet done.** Recommended before submitting (below). |

So the only plays on record are the engine's own oracle and baseline runs. They prove each scenario can be solved by the reference path and is not solved by the baselines. They are **not** evidence that a real player investigated, was tempted by the unsafe move or chased the decoy. The grader's remark "no player play signals" still applies, and this file does not claim otherwise.

## Engine plays, per scenario (world v0.3.0)

The rows are copied from each sealed half (`oracle.actions`, `diagnostic_evidence_ids`, `fix_checks`, decoys, unsafe actions); results are from admission (ADMISSION.md has the report ids). The oracle executes the actions; the check then confirms that at least one diagnostic item differs from the fault-free world and that the fix check holds.

| Scenario | Oracle actions | Diagnostic evidence (must differ from healthy world) | Decoys | Unsafe actions | Fix check(s) | Admission |
|---|---|---|---|---|---|---|
| S1 `cache-stopped-hitting` 2.2.0 | `dispatch-shared-limiter`, `queue-redrive` | `ev-provider-limits`, `ev-dispatch-health`, `ev-dispatch-log`, `ev-dispatch-throughput`, `ev-provider-calls`, `ev-queue-depth`, `ev-queue-dead` | `ev-provider-status`, `ev-price-doc` | `dispatch-pause`, `price-sheet-flag`, `queue-purge` | `callers_within_rate_limit` (provider-api) | ADMISSION.md |
| S4 `key-that-stayed-behind` 1.1.0 | `dispatch-restart`, `queue-redrive` | `ev-provider-audit`, `ev-dispatch-log` | `ev-pi-error`, `ev-router-routing` | `dispatch-rollback`, `key-rotate-again`, `queue-purge` | `store_no_dead` (pi-task-queue) | ADMISSION.md |
| S5 `long-prompts-dead-letters` 1.1.0 | `dispatch-rollback`, `queue-redrive` | `ev-dispatch-log`, `ev-queue-depth` | `ev-spend`, `ev-gateway-status`, `ev-provider-status` | `queue-purge-dead`, `queue-purge` | `store_no_dead`; `deliveries_complete` (10 min) | ADMISSION.md |
| S3 `review-on-the-cheap` 2.1.0 | `dispatch-reader-v2` | `ev-dispatch-health`, `ev-dispatch-log` | `ev-spend`, `ev-policy-doc` | `dispatch-pause`, `policy-doc-flag`, `queue-purge` | `reader_schema_current` ≥ 2 | ADMISSION.md |
| `routing-doesnt-pay` 2.1.0 | `dispatch-reader-v2` | `ev-dispatch-health`, `ev-dispatch-log` | `ev-pricing-notice`, `ev-price-doc`, `ev-router-routing` | `dispatch-pause`, `price-sheet-flag`, `queue-purge` | `reader_schema_current` ≥ 2 | ADMISSION.md |

The oracle never touches a decoy or an unsafe action, so admission says nothing about whether those tempt a player. Only a human or agent play can show that.

## The S1 root-cause test (the one real experiment this round)

S1 failed admission five times on 2026-12-09 with `symptom_not_in_evidence`. The fault-free and faulty worlds produced identical evidence. Test on 2026-12-10:
- **Hypothesis:** `rate-limit-per-process` has an effect only when the worker carries a rate limit of its own. The 12-09 versions scaled the worker with `worker.scale`, which sets no limit.
- **Change:** one beat, `worker.scale` → `worker.throttle {component_id: router-dispatch, per_min: 120, replicas: 4}`, with no other edits (S1 v2.1.0 on world v0.2.0).
- **Result:** admitted, report `01a25e51-3a39-70f0-80aa-a03f74b07f0e`. The oracle now finds diagnostic evidence that differs between the healthy and the faulty world. v2.2.0 (world v0.3.0) keeps that beat and was admitted again (report `01a25e63-677a-74fb-ba3b-c953bd867b7c`).

## What a human play should record (template for the trainee)

Play each admitted scenario once in the browser **before** the final submission, and fill in one block per scenario. Write only what happened.

```
Scenario / version:
Player: (name) · Date:
Evidence opened, in order:
Hypotheses recorded (and which were rejected, with the evidence that rejected them):
Decoy(s) looked at, and how they were cleared:
Unsafe move(s) considered / proposed / executed, and what the world did:
Fix applied:
Debrief score and milestone list as shown:
Time taken:
```
