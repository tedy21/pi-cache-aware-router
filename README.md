# Copperline Router: cost-aware model routing for Pi

A Pi extension that chooses, call by call and sub-task by sub-task, which model and reasoning effort handle the next piece of work. It prices every switch against the warm prompt cache, keeps the routing **policy** separate from the **engines** that suggest a model, explains each decision to the engineer, and can be switched off with one command.

> **Status (2026-12-12).** The router is built and has run on the five held-out tasks: Best passed 1 of 5, A 0 of 5, B 0 of 5. **This does not show that routing helps.** Provider limits cut short all five A runs and two B runs, and a failover by the router ended one Best run. Start with the [memo](MEMO.md), then [RESULTS.md](RESULTS.md), [CLAIMS.md](CLAIMS.md) and [KNOWN_GAPS.md](KNOWN_GAPS.md). How it works: [DESIGN.md](DESIGN.md). Its rules: [POLICY.md](POLICY.md).

## Pinned platform

| Component | Version | Evidence |
|---|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.8.0` | `plugin_loaded.piVersion` in every trace |
| Harbor | `harbor==0.28.0` (`uv tool install harbor==0.28.0`) | |
| Agent adapter | Harbor's built-in `pi` adapter, subclassed as `harbor_agent/copperline_pi.py:CopperlinePi` (pins Pi 1.8.0, loads the router) | plugin seen loaded in a Harbor trial: `runs/harbor-smoke/`, `docs/experiments/2026-12-12-t22-harbor-plugin.md` |
| Dataset | SWE-rebench on Harbor (`swe-rebench/<task-id>`); held-out ids in [HELDOUT.md](HELDOUT.md) | |
| Node.js | 22.x (Pi requires ≥ 22.19.0) | |

## Install the plugin into the pinned Pi

Run Pi only in a container or VM without your own credentials on it (Pi has no permission prompts, and extensions run with full access). Inside it:

```bash
npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.8.0 && pi install git:github.com/tedy21/pi-cache-aware-router@final
```

Then select the router with `pi --model copperline/auto`. `pi install` reads the `pi.extensions` entry in `package.json` (`./src/index.ts`) and installs the one runtime dependency (`yaml`). Pi itself and `typebox` are peer dependencies that Pi provides. Routed sub-tasks are an explicit capability: set `COPPERLINE_SUBTASKS=1` before starting Pi to register `routed_subtask`; the extension does not alter the active tools later in the session. This was checked in a throwaway container with a local copy of the package: `plugin_loaded` was written with no `-e` flag. The `final` tag is created at submission (plan T33).

## Run a configuration through Harbor on a list of task ids

```bash
scripts/harbor-run.sh <A|B|Best> <tune|heldout> [task-id ...]
# e.g. scripts/harbor-run.sh Best heldout            # all five ids in HELDOUT.md
#      scripts/harbor-run.sh A tune BerriAI__litellm-14715
```

| Config | What runs | Model |
|---|---|---|
| A | Pi pinned to the strongest model in the pool, default effort | `policy.yaml` `off_model` (`google/gemini-4-hydrogen`) |
| B | Pi pinned to the cheapest model in the pool | first economy model (`nvidia/nvidia/nemotron-3.5-lightning-30b-a3b`) |
| Best | Pi with the router, engine named in `policy.yaml` (`rules`) | `copperline/auto` |

- **Same setup for all three:** the same agent, Pi install and trace format. A and B load the router but do not select it, and its sub-task tool is removed there, so they offer exactly Pi's own tools.
- **Keys** come only from `./.env` (copy `.env.example`), through Harbor's `--env-file`.
- **Collection:** each finished job is copied into `runs/<purpose>/<config>/<task>/<stamp>/` (Harbor result, Pi session file, decision traces). The copy is refused if any file contains a key value.
- **Tuning vs held-out:** a held-out id is refused as `tune`.

Then regenerate the reports from the committed files:

```bash
npm run results     # RESULTS.md; fails if any held-out id lacks a run for A, B or Best
npm run failures    # FAILURES.md + Brier score vs PREDICTIONS.md as committed at tag `interim`
npm run traces:heldout   # traces/heldout/Best/: the Best decision records joined with each task's outcome
# add `-- --check` to any of these to verify the committed file matches the runs
```

## How the router works (short)

- **Per call:** before every model request, Pi calls the router (`registerVirtualModel` → `route()`).
  - The engine named in `policy.yaml` *advises* a tier and effort. The engines are `rules` (E-A: keyword hints + run signals) and `logistic` (E-B: weights are a labelled **prior, not trained**, KNOWN_GAPS G-016).
  - The policy rules *decide* (`src/policy/decide.ts`). Every decision record names the one rule that decided.
  - Floors (`payments/`, `auth/`), mid-turn stays, cooldowns, the switch limit, the cost ceiling and the stay-versus-switch cost check are never overridden by the engine.
- **Per sub-task:** on `copperline/auto` the model can call `routed_subtask` with a written spec. The same policy picks the sub-task's model. It runs in a child Pi with a fresh context that contains only the spec, and its usage is added back with `pi.appendUsage`.

Sub-task routing is an explicit startup capability (`COPPERLINE_SUBTASKS=1`). The Harbor runner enables it for Best only; A and B keep Pi's original tool declarations. The extension never changes the parent's active tools in `session_start`. For local use, set the flag before starting the routed Pi process.
- **Failures:** provider errors are classed as 413, 429, auth, 5xx or other. The model that failed rests, and the call moves to a model of the same tier or higher. When nothing healthy is left, the request fails loudly. There is never a silent fallback.
- **Traces:** one JSONL record per decision and per sub-task, holding:
  - engine input and advice;
  - the rule that decided and the rules it held back;
  - the stay and switch cost estimates;
  - the usage the provider reported, and the outcome.

  No prompt text is recorded except the written sub-task spec. Task text reaches the engine only as keyword hint ids (`hard:refactor`, `easy:typo`).

Inside Pi:

| Command | What it does |
|---|---|
| `/route` | Explains the latest decisions in plain words: model, rule, why, engine advice |
| `/route off` | Routing off: every call goes to `off_model` (configuration A) |
| `/route on` | Routing back on |
| `/route pin <provider/model>` | Every call goes to that allowed model |
| `/route receipt` | Writes and shows this task's receipt (also written when the session ends) |

Floors still apply when routing is off or pinned. A receipt shows the model mix, cost, cache hit rate, and the estimated cost of staying pinned to A's model. That last figure is a repricing of this task's tokens, labelled as an estimate.

## Development

```bash
npm ci
npm run check                     # prettier + eslint + tsc + vitest (324 tests)
npm run docker:build              # pi-router-dev:1.8.0 (node 22.23.1 + Pi 1.8.0)
scripts/pi-docker.sh -e /opt/router/src/index.ts --model copperline/auto -p "your prompt"
# traces: .sandbox/.router/traces/<session-id>.jsonl (ROUTER_TRACE_DIR overrides; ROUTER_POLICY_DIR for another policy folder)
python3 scripts/route-integration.py   # container test of /route and the receipt (no keys needed)
npm run audit:traces -- <trace dirs>   # integrity checks on traces
npm run explain -- <trace.jsonl> <seq>  # one decision in plain words: which model, why, what staying would have cost
npm run cache:blocks                   # NVIDIA cache block size, measured over every committed run (F22)
npm run train:logistic                 # train E-B weights from tuning traces (refuses on too little data)
```

`scripts/pi-docker.sh` runs Pi as a non-root user with all capabilities dropped. Its working folder is `./.sandbox/` (git-ignored), the router is mounted read-only, and keys come only from `--env-file .env`. They never live in the host shell.

## Repository map

| Path | Purpose |
|---|---|
| `src/` | The extension. Only `src/index.ts` touches Pi. Engines `src/engines/`, policy `src/policy/`, estimator `src/cost/`, signals `src/signals/`, sub-tasks `src/subtask/`, traces `src/trace/`, report arithmetic `src/results/` and `src/failures/` |
| `policy/` | `policy.yaml` (rules, tiers) and `prices.yaml` (reference prices with sources) |
| `harbor_agent/` | The Harbor agent (Python) |
| `scripts/` | Run, collect, results, failures, audit, training, container helpers |
| `test/` | Unit and integration tests (`npm test`) |
| `runs/` | Run files: `runs/heldout/` (the only source of RESULTS.md), `runs/tune/`, `runs/harbor-smoke/` |
| `traces/` | `traces/heldout/Best/`: decision records of the held-out Best runs with the task outcome; `traces/demo/`: provider-backed demonstrations of a sub-task and of attempted compactions (not results); `traces/container/`: earlier container checks; `traces/induced.json`: faults we caused on purpose |
| `docs/experiments/` | What we observed in our own runs, with findings F1–F27 |
| `DESIGN.md`, `POLICY.md`, `KNOWN_GAPS.md` | Design, policy for non-engineers, gaps |
| `PREDICTIONS.md`, `HELDOUT.md` | Interim predictions (scored as committed at tag `interim`); the held-out task list as received |
| `RESULTS.md` | Generated: A, B and Best on the held-out tasks |
| `FAILURES.md` | Generated: every failure in the traces, the predictions scored |
| `CLAIMS.md`, `MEMO.md` | Each claim with its confidence and evidence; the memo to Copperline's VP of Engineering |
| `FINAL_*_AUDIT.md`, `FINAL_VERIFICATION.md` | Dated self-audits from 2026-12-11, before any provider run; kept as records, superseded by the files above |
| `interim/` | Interim submission: Sim Hours world and scenarios |
| `plan.md` | Living plan, decisions and log |

## Credits and what is ours

All code in this repository was written for this project (with AI coding agents, checked by us). Nothing is copied verbatim from another project. What we read or followed:

| Source | License | How we used it | Our parts |
|---|---|---|---|
| Pi 1.8.0 `examples/extensions/jev-router.ts` | MIT | Read to learn the `registerVirtualModel` / `route()` contract | All of `src/` |
| Pi 1.8.0 `examples/extensions/subagent/` | MIT | `src/subtask/run.ts` follows its pattern: spawn `pi --mode json -p --no-session` and sum usage from `message_end` events. The code is rewritten, not copied | Spec format, `-ne` (no router inside the child), routing the child through our policy, `subtask` records, `pi.appendUsage` accounting |
| Harbor 0.28.0 `harbor.agents.installed.pi.Pi` | Apache-2.0 | `harbor_agent/copperline_pi.py` **subclasses** it (imported, not copied): Harbor's own install and run steps are used unchanged | The subclass: Pi version pin, router upload, `--extension` flag, trace dir, key allow-list |
| Pi docs (`docs/*.md` in the package) | MIT | Source for the documented facts marked [doc] in DESIGN.md | |

Third-party runtime dependency: `yaml@2.9.0` (ISC; reviewed: no npm lifecycle install scripts (its only install-named script is `docs:install`, which npm never runs on install), no dependencies of its own; installed with `--ignore-scripts` anyway).
