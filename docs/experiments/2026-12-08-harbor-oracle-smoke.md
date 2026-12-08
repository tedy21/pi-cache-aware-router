# Harbor + SWE-rebench pipeline smoke test with the oracle agent (2026-12-08)

**Goal:** prove the evaluation pipeline works end to end (Harbor downloads a SWE-rebench task, builds its Docker environment, applies a change, runs the repository's own tests, records pass/fail) **before** provider keys exist.

**Why the oracle agent:** Harbor's built-in `oracle` agent applies the task's known reference fix, with no AI model and no keys. A pass shows the pipeline is sound; it says nothing about Pi or the router.

## Setup
| Item | Value |
|---|---|
| Harbor | `harbor==0.28.0`, installed with `uv tool install harbor==0.28.0` (lock file also records 0.28.0) |
| Dataset | `swe-rebench/swe-rebench-leaderboard` (860 Python tasks); resolved to version `sha256:ebe7444e313a0d8db94fa541139826eaebe2b0abcd4900c6f73e750494910dca` |
| Task | `BerriAI__litellm-14715` (first task selected by `--n-tasks 1`) |
| Agent | `oracle` |
| Docker | 29.10.1; `docker run hello-world` OK |

## Command
```bash
harbor run -d swe-rebench/swe-rebench-leaderboard -a oracle -l 1 -n 1 -o jobs
```

## Result
| Trials | Exceptions | Reward | Wall-clock |
|---|---|---|---|
| 1 | 0 | **1.0** (tests passed) | 5 min 50 s (18:01:43 → 18:07:34) |

Output: `jobs/2026-12-08__18-01-25/` (git-ignored; job dir holds `result.json`, `lock.json`, `config.json` and the trial folder with `agent/`, `verifier/`, `trial.log`).

## What this shows and does not show
- Shows: Harbor 0.28.0, Docker and the SWE-rebench leaderboard dataset work on this machine; one task takes ~6 minutes even with no AI work, mostly environment setup. That sets a floor for planning held-out runs.
- Does not show: Pi running through Harbor's `pi` adapter, or our router loaded in a Harbor run (BRIEF R9). Both need provider keys (plan T01, T22).
- The held-out list (Friday) must name tasks from a pinned dataset version; we will pin `sha256:ebe7444e…` unless the program team says otherwise.
