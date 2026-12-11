# T22: the router loaded inside a Harbor run (2026-12-12)

**Goal:** the brief asks us to "name the Harbor version and the agent adapter you run Pi through, and show in a trace that your plugin was loaded in a Harbor run" (BRIEF R9). This needs no provider keys: the router writes `plugin_loaded` when Pi starts, before any model call.

**Setup:**
- Harbor 0.28.0 (`uv tool install harbor==0.28.0`).
- Agent `harbor_agent/copperline_pi.py:CopperlinePi`. It is a subclass of Harbor's built-in `pi` adapter (`harbor.agents.installed.pi.Pi`) and adds only these things:
  - pins Pi to 1.8.0;
  - uploads `src/`, `policy/` and `node_modules/yaml` to `/opt/copperline`, owned by root and not writable by the agent user;
  - adds `--extension /opt/copperline/src/index.ts`;
  - sets `ROUTER_TRACE_DIR` inside Harbor's agent logs dir, so traces come back with the trial;
  - passes an allow-list of key names to the pi process only. Harbor's `--ae` would write key values into the job's `config.json`, so it is not used.
- Task `swe-rebench/BerriAI__litellm-14715` from `swe-rebench/swe-rebench-leaderboard`. This is a tuning-side task, not on the held-out list.
- **No `.env`, so no keys.**

```
$ PYTHONPATH=. harbor run -d swe-rebench/swe-rebench-leaderboard -i 'swe-rebench/BerriAI__litellm-14715' \
    -a harbor_agent.copperline_pi:CopperlinePi -m copperline/auto --skip-credential-checks \
    --agent-setup-timeout-multiplier 4 -n 1 -o jobs --job-name t22-plugin-smoke-3 -y
Trials 1, reward 0.0, total runtime 3m 21s
```

Result (copied to `runs/harbor-smoke/t22-plugin-smoke-3/`):
```
agent_info: {"name": "copperline-pi", "version": "1.8.0", "model_info": {"name": "copperline/auto"}}
trace 01a266ef-….jsonl:
  plugin_loaded  routerVersion 0.0.1, piVersion 1.8.0, engine rules, policy 1.1.1
  decision       engine E-NO-EVIDENCE → policy START → openrouter/nvidia/nemotron-3.5-lightning:free, medium
                 outcome error: "Virtual model copperline/auto routed to …, which has no credentials."
receipt: 1 decision, 0 completed, 1 error, 0 switches, actual $0, reference $0
```
Reward 0.0 is expected: with no keys Pi cannot call a model, so the task cannot be solved.

## Earlier attempts (kept so the setup flags are explained)
| Job | What failed | Change |
|---|---|---|
| `t22-plugin-smoke` | `-i BerriAI__litellm-14715` matched nothing | Task names need the `swe-rebench/` prefix |
| (same name, re-run) | The Pi install step failed: cloning nvm from GitHub gave "Connection reset by peer" | Retried |
| `t22-plugin-smoke-2` | `AgentSetupTimeoutError` after 360 s, because nvm, Node 22 and Pi took longer on a slow network | `--agent-setup-timeout-multiplier 4`, now part of `scripts/harbor-run.sh` |

## Findings
| # | Finding | Evidence |
|---|---|---|
| F14 | The plugin loads in a Harbor run. The trace, receipt and decision come back under `agent/copperline-traces/` of the trial | run, above |
| F15 | Pi's first-call size estimate in a real SWE-rebench task was **1,802 tokens** (`shapeSource.newInputTokens: estimated_context_minus_prefix`), against the ~33K the program reports. This supports G-019: `request.messages` likely leaves out the system prompt and tool definitions. Not confirmed until a keyed call reports usage | trace `estimate.shape` |
| F16 | Agent setup (nvm, Node 22, Pi 1.8.0) can take more than Harbor's default 360 s; it ran in under 3.5 min once it succeeded. Held-out runs use the 4× setup timeout | jobs 2 and 3 |

## How the three configurations run
`scripts/harbor-run.sh <A|B|Best> <task-id> <tune|heldout>` (form at the time; since 12-12 (g) it is `<A|B|Best> <tune|heldout> [ids…]`). The same agent, install and trace format serve all three; only `-m` changes. Models are read from `policy/policy.yaml`:
- A: `off_model`
- B: the first economy model
- Best: `copperline/auto`

The job name includes the purpose and the policy version. The script refuses to run a `HELDOUT.md` id as `tune`.

**Not yet seen:** a keyed run (A, B or Best) that reaches a provider. Whether Harbor's `-t swe-rebench/<id>_interface` resolves the held-out ids is checked at T27, without tuning on them.
