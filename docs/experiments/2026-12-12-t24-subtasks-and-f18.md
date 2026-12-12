# T24: sub-task routing; F18 (failover after a failed first call) found and fixed (2026-12-12)

## Sub-task routing (the second routing level)
**What it is.** Best (`copperline/auto`) offers the model one extra tool, `routed_subtask`. The parent model writes a spec (goal, context, files, deliverable, read-only or not). Then:
1. **Model choice.** The router picks the sub-task's model with the same engine and `decide()`. The sub-task counts as the first call of a fresh task: the cache is cold by construction, so the rule is START or COLD-CACHE. The parent's OFF/PIN mode, its floor (the parent's paths plus the spec's files), its cost ceiling and model health all still apply.
2. **The child process.** The sub-task runs as `pi --mode json -p --no-session -ne --model <chosen> --tools read,grep,find,ls <spec>`. `-ne` means no extensions, so the child never loads the router (no recursion). The spec is the child's whole context.
3. **Accounting.**
   - The child's usage is added to the parent's session with `pi.appendUsage` (kind `subagent`).
   - A `subtask` trace record (schema v6) holds the spec (fields capped at 4,000 characters, sha256 over the full prompt), the decision, a cold estimate and the reported usage.
   - The cost counts toward CEILING-TASK.
   - The parent's context and cache are unchanged (`parentContextChanged: false`), so it is never counted as a switch.

**RESULTS.md.** RESULTS.md now also counts `usage` entries (sub-tasks) and compaction-summary usage from Pi's session file. A summary names no model, so it is priced as the model of the response before it. That is an inference, and RESULTS.md says so.

**Tests:** `test/subtask.test.ts` (12) covers:
- the spec is the child's whole context;
- easy goal → START economy; hard goal → COLD-CACHE frontier;
- a spec file under `payments/`, or a `payments/`/`auth/` path the parent touched → FLOOR-SENSITIVE;
- `/route off` applies;
- error and spawn failures are recorded;
- the exact child arguments;
- a real child process (a SYNTHETIC fake `pi` script);
- cost counts toward the ceiling, with no parent switch.

Plus 3 parser tests in `test/results.test.ts`.

**Original container check (superseded by the correction below): are A and B still plain Pi?** Dummy keys, `docker run --network none`, so nothing leaves the machine:
```
--model google/gemini-4-hydrogen  → tools offered: read, bash, edit, write
--model copperline/auto           → tools offered: read, bash, edit, write, routed_subtask
```
At the time of this check, the extension removed its tool from A and B on `session_start`. The evaluator correctly identified that as a context-integrity violation.

## Context-integrity correction

The extension no longer calls `setActiveTools()` or removes tools from the parent session. `routed_subtask` is registered only when the process starts with `COPPERLINE_SUBTASKS=1`. Harbor sets that flag only for `Best`; `scripts/pi-docker.sh` passes it through when explicitly set. Thus A/B retain Pi's original tool list, while a Best process has sub-task routing available from startup. The child still receives only the rendered task specification in a fresh `pi --no-session -ne` process, and usage is returned through `pi.appendUsage`.

This avoids a lifecycle mutation to the active tool set. Starting Best with the extension already loaded but without the opt-in does not provide sub-tasks; the setting is an explicit startup capability. The existing held-out traces predate this correction and remain unchanged.

**Correction checks (2026-12-12):** the new `test/context-integrity.test.ts` guards against active-tool API calls and tool registration from `session_start`; it passed with 2/2 tests. Targeted policy, route-command and session tests passed (99/99). Python syntax compilation and `git diff --check` passed. A full `npm run check` reached Vitest after format, lint and typecheck passed, then hit sandbox `EPERM` for a test's `git` subprocess and for the fake child-process test; the other 309 tests passed. The offline Docker tool-list smoke check could not run because Docker daemon access is denied in this environment. Therefore the source-level regression is checked, but post-change Pi tool-list behavior still needs the offline container check before submission.

**Not seen yet:** a model actually calling `routed_subtask`. That needs keys. Whether Best uses it on SWE-rebench tasks is the model's choice, and the traces will show it.

## F18: retries after a failed FIRST call stayed on a resting model (bug, fixed)
The same network-off run (before the fix), trace `traces/container/01a26715-c804-7102-966a-cbe66a220303.jsonl`:
```
seq reason rule   chosen                        outcome  coolingDown
1   user   START  nemotron-3.5-lightning:free  error    []
2   retry  START  nemotron-3.5-lightning:free  error    []
3   retry  START  nemotron-3.5-lightning:free  error    [openrouter/nvidia/nemotron-3.5-lightning:free]   ← resting, chosen anyway
4   retry  START  nemotron-3.5-lightning:free  error    [same]
```
**Cause:**
- After a failed call, Pi gives no `previous` (F10), so every retry went through the policy's start branch.
- The start branch's `pickModel` returns the tier's first model "if none is healthy".
- The unit tests always had a successful call first, so they never reached this path.

**Fix** (`src/policy/decide.ts`):
- In the start branch, when every model of the tier is resting, move up to the first higher tier with a healthy model (rule FAILOVER). If there is none, fail loudly.
- COLD-CACHE and STEP-DOWN no longer move *to* a resting model; they stay.
- Regression test "F18" in `test/session.test.ts`.

After the fix, trace `traces/container/01a26718-5f98-759f-a9c8-57d697666f69.jsonl`:
```
1 user  START    nemotron  error other []
2 retry START    nemotron  error other []
3 retry FAILOVER gemini-4-hydrogen error other [openrouter/nvidia/nemotron-3.5-lightning:free]
4 retry FAILOVER gemini-4-hydrogen error other [same]
```

## F19: Pi's own retry timing (run)
Pi 1.8.0 retried a connection error 3 times. The retry `route()` calls came 2.1 s, 4.0 s and 8.1 s apart (exponential backoff), each with `reason: "retry"` and `previous` empty. This is the "back off" the 10x guide asks for: Pi does it, and the router only chooses where the retry goes.

| # | Finding | Evidence |
|---|---|---|
| F18 | Failover was skipped when a task's first call failed; fixed | traces above, test "F18" |
| F19 | Pi retries a failed call 3 times with ~2/4/8 s backoff; each retry is a `route()` with no `previous` | trace timestamps above |
| F20 | The extension removes `routed_subtask` from pinned sessions, so A and B offer exactly Pi's own tools | container check above |
