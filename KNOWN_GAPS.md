# Known gaps

Every gap or limitation we know of, kept current. An undisclosed gap that grading finds caps every rubric row at 3, so we add a gap here **when we notice it**, not at the end.

| # | Gap | Impact | Since | Status |
|---|---|---|---|---|
| G-001 | No provider API access configured yet | No real model calls, so no observed cache behaviour and no runs | 2026-12-08 | open |
| G-002 | Plugin not implemented yet | Nothing in the README is functional | 2026-12-08 | open |
| G-003 | Dev machine has ~15 GB free disk; the brief recommends ~30 GB for SWE-rebench runs | Held-out runs may need to be sequential, with cleanup between tasks, or run elsewhere | 2026-12-08 | **resolved 2026-12-08**: disk cleaned up, 184 GB free |
| G-004 | All Pi behaviour is so far taken from the Pi 1.8.0 docs only; none is confirmed by experiment | Design assumptions may not hold | 2026-12-08 | open (experiments E1–E6 in plan.md) |
