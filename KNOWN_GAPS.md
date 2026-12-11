# Known gaps

Every gap or limitation we know of, kept current. An undisclosed gap that grading finds caps every rubric row at 3, so we add a gap here **when we notice it**, not at the end.

| # | Gap | Impact | Since | Status |
|---|---|---|---|---|
| G-001 | No provider API access configured yet | No real model calls, so no observed cache behaviour and no runs | 2026-12-08 | open |
| G-002 | Plugin not implemented yet | Nothing in the README is functional | 2026-12-08 | open |
| G-003 | Dev machine has ~15 GB free disk; the brief recommends ~30 GB for SWE-rebench runs | Held-out runs may need to be sequential, with cleanup between tasks, or run elsewhere | 2026-12-08 | **resolved 2026-12-08**: disk cleaned up, 184 GB free |
| G-004 | All Pi behaviour is so far taken from the Pi 1.8.0 docs only; none is confirmed by experiment | Design assumptions may not hold | 2026-12-08 | open (experiments E1–E6 in plan.md) |
| G-005 | A decision is written when its response ends (or at the next request or session end). If the Pi process crashes in between, that decision record is lost | Traces can miss the last decision of a crashed run | 2026-12-08 | open; FAILURES.md will count crashes from Harbor logs |
| G-006 | Skeleton router: no policy layer, no engines (`policy.outcome: "not_implemented"` in traces). The stay-vs-switch estimate is now written (T17, 12-11) | It cannot save money yet; it only proves loading, tracing and pricing | 2026-12-08 | open (T18-T21) |
| G-007 | `npm audit`: 2 low-severity advisories in `minimatch` inside Pi 1.8.0's dependency tree (GHSA-3924-r96c-gp9w). Only Pi's types are used on the host; the fix (`--force`) would change the pinned Pi version | Low | 2026-12-08 | accepted |
| G-008 | When Pi itself rejects a route, the trace's `dispatched` names the virtual model, not the physical one (docs/experiments/2026-12-08-t07-skeleton-smoke.md, F4) | Analysis must not assume `dispatched` = `chosen` | 2026-12-08 | open (handle in results scripts) |
| G-009 | Cache lifetimes in `policy/prices.yaml` (300 s for both models) are assumptions (`evidence: assume`): no published TTL for Gemini implicit caching or OpenRouter-hosted Nemotron was found yet. Cache read prices are Pi-catalog figures, not doc | Cold/warm estimates (T17) may be wrong until E6 measures the TTL | 2026-12-11 | open (E6) |
| G-010 | Policy thresholds (step-up/down counts, cooldown, $3.00 ceiling, 30 s latency target) are starting values, not tuned | Routing may step up too often or too rarely | 2026-12-11 | open (T25 tuning, then frozen at T26) |
| G-011 | The first call's estimate counts the prompt as 0 tokens: Pi gives no context size in the first `route()` call (F8). The record marks it `unknown_counted_as_zero`. Later calls use the previous call's reported input. The estimator also treats the prefix as all-warm or all-cold (no partial hits) and ignores minimum cacheable sizes (M18) | First-call estimates are too low; partial cache hits show as estimate-vs-actual drift | 2026-12-11 | open; measured once keys exist (E5, E6) |
| G-012 | Signal heuristics: a failing test is recognised only for listed runners (pytest, unittest, tox, jest, vitest, go test, cargo test, …); edit regions are 20-line buckets; shell commands raise the floor on any word that names a sensitive folder (over-matches, e.g. `echo auth`). None checked on real tool calls yet | Missed test failures delay a step-up; over-matching raises the floor (cost) more often than needed | 2026-12-11 | open; check against tuning-run traces (T25) |
