# Copperline Router: cost-aware model routing for Pi

A Pi extension that chooses, call by call and sub-task by sub-task, which model and reasoning effort handle the next piece of work. It prices every switch against the warm prompt cache, keeps the routing **policy** separate from the **engines** that suggest a model, explains each decision to the engineer, and can be switched off with one command.

> **Status: work in progress (TRP2 Week 1).** Nothing below is implemented yet unless [plan.md](plan.md) ticks it. Known limitations are in [KNOWN_GAPS.md](KNOWN_GAPS.md).

## Pinned platform

| Component | Version | Status |
|---|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.8.0` | container image `pi-router-dev:1.8.0` (`docker/Dockerfile`) |
| Harbor | `harbor==0.28.0`, built-in `pi` adapter subclassed as `harbor_agent/copperline_pi.py:CopperlinePi` | plugin seen loaded in a Harbor trial (no keys yet): `runs/harbor-smoke/`, `docs/experiments/2026-12-12-t22-harbor-plugin.md` |
| SWE-rebench | `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e…` | one task passed with the oracle agent (2026-12-08) |
| Node.js | 22.x (Pi requires ≥ 22.19.0) | |

## Install and run

Run one task through Harbor 0.28.0 with Pi 1.8.0 and the router loaded (keys come only from `.env`):

```
scripts/harbor-run.sh <A|B|Best> <task-id> <tune|heldout>
# e.g. scripts/harbor-run.sh Best BerriAI__litellm-14715 tune
```

A = Pi pinned to `off_model`, B = Pi pinned to the first economy model, Best = `copperline/auto`. All three use the same agent (`harbor_agent/copperline_pi.py`), so all three write decision traces to `jobs/<job>/<trial>/agent/copperline-traces/`. After each run, copy it into the repository and regenerate the results (fails if any held-out id lacks a run for A, B or Best):

```
npm run collect -- jobs/<job-name>
npm run results            # writes RESULTS.md; `npm run results -- --check` verifies it
npm run failures           # writes FAILURES.md + Brier score vs PREDICTIONS.md at tag `interim`
```

_Still to add: one install command for using the plugin outside Harbor (T30c)._

## Run Pi in the container (development)

```bash
npm run docker:build              # builds pi-router-dev:1.8.0 (node 22.23.1 + Pi 1.8.0)
scripts/pi-docker.sh --version    # prints 1.8.0
scripts/pi-docker.sh              # interactive Pi; working folder is ./.sandbox
```

Keys are read from `./.env` (copy `.env.example`); if the file is missing, Pi starts with no credentials.

## Try the router

The router is the virtual model `copperline/auto`. Its settings are in two files a non-engineer can read: [`policy/policy.yaml`](policy/policy.yaml) (allowed models by tier, floors, step-up/step-down and no-switch rules) and [`policy/prices.yaml`](policy/prices.yaml) (reference prices with source and evidence label). The router refuses to load if either file is invalid and lists every problem.

Before every model request, the engine named in `policy.yaml` (`rules`, or `logistic`: a small regression whose shipped weights are a labelled prior until trained with `npm run train:logistic`) *advises* a tier, and the policy rules *decide*; floors, cooldowns and the stay-versus-switch cost check are never overridden by the engine. Each decision is one JSONL record holding the engine's input and advice, the policy rule that decided (and any it held back), the cost estimate and the actual usage. No prompt text is recorded: task text only reaches the engine as keyword hint ids (`hard:refactor`, `easy:typo`).

Inside Pi:

| Command | What it does |
|---|---|
| `/route` | Explains the latest decisions in plain words: model, rule, why, engine advice |
| `/route off` | Routing off: every call goes to the policy's `off_model` (configuration A) |
| `/route on` | Routing back on |
| `/route pin <provider/model>` | Every call goes to that allowed model |
| `/route receipt` | Writes and shows this task's receipt (also written automatically when the session ends) |

Floors (`payments/`, `auth/`) still apply when routing is off or pinned. Receipts go next to the traces as `<session-id>.receipt.json` and `.receipt.txt`. Their pinned-A figure is an estimate (this task's tokens repriced at A's list prices), and is labelled as one.

```bash
scripts/pi-docker.sh -e /opt/router/src/index.ts --model copperline/auto -p "your prompt"
# traces: .sandbox/.router/traces/<session-id>.jsonl   (override with ROUTER_TRACE_DIR)
# another policy folder: ROUTER_POLICY_DIR=/path/inside/container
```

Container integration test for `/route` and the receipt (no keys needed): `scripts/route-integration.py`.

## Safety

Pi has no permission prompts, and extensions run with full access to the machine. **Pi runs only inside the Docker container** (`scripts/pi-docker.sh`):

- it runs as a non-root user with all Linux capabilities dropped;
- it works in `./.sandbox/` (git-ignored), never in this repository;
- the router source is mounted read-only;
- keys are passed only with `--env-file .env` (git-ignored, see `.env.example`) and never live in the host shell.

## Repository map

| Path | Purpose |
|---|---|
| `plan.md` | Living plan and master checklist |
| `KNOWN_GAPS.md` | Every known gap or limitation |
| `src/` | Router extension; only `src/index.ts` touches Pi |
| `test/` | Unit tests (`npm test`) |
| `docs/experiments/` | Logs of what we observed in our own runs |
| `interim/` | Interim submission: Sim Hours world, scenarios, sources (to come) |
| `PREDICTIONS.md` | Failure predictions, frozen at the interim deadline (to come) |

## Credits

No code is copied so far. We read Pi's example router `examples/extensions/jev-router.ts` (Pi 1.8.0, MIT) to learn the `registerVirtualModel` / `route()` contract; all code in `src/` is ours. Forked code, if any, will be credited here with our own parts marked.
