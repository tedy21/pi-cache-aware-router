# Copperline Router: cost-aware model routing for Pi

A Pi extension that chooses, call by call and sub-task by sub-task, which model and reasoning effort handle the next piece of work. It prices every switch against the warm prompt cache, keeps the routing **policy** separate from the **engines** that suggest a model, explains each decision to the engineer, and can be switched off with one command.

> **Status: work in progress (TRP2 Week 1).** Nothing below is implemented yet unless [plan.md](plan.md) ticks it. Known limitations are in [KNOWN_GAPS.md](KNOWN_GAPS.md).

## Pinned platform

| Component | Version | Status |
|---|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.8.0` | container image `pi-router-dev:1.8.0` (`docker/Dockerfile`) |
| Harbor | `harbor==0.28.0`, built-in `pi` agent adapter | chosen; not installed yet |
| Node.js | 22.x (Pi requires ≥ 22.19.0) | |

## Install and run

_To be written. The final version gives one command that installs the plugin into the pinned Pi, and one command that runs a configuration (A, B or Best) through Harbor on a list of task ids._

## Run Pi in the container (development)

```bash
npm run docker:build              # builds pi-router-dev:1.8.0 (node 22.23.1 + Pi 1.8.0)
scripts/pi-docker.sh --version    # prints 1.8.0
scripts/pi-docker.sh              # interactive Pi; working folder is ./.sandbox
```

Keys are read from `./.env` (copy `.env.example`); if the file is missing, Pi starts with no credentials.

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
| `interim/` | Interim submission: Sim Hours world, scenarios, sources (to come) |
| `PREDICTIONS.md` | Failure predictions, frozen at the interim deadline (to come) |

## Credits

None yet. Any forked code (for example from `pi-jev-router` or Pi's `examples/extensions/subagent`) will be credited here, with our own parts marked.
