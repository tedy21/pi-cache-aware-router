# Copperline Router: cost-aware model routing for Pi

A Pi extension that chooses, call by call and sub-task by sub-task, which model and reasoning effort handle the next piece of work. It prices every switch against the warm prompt cache, keeps the routing **policy** separate from the **engines** that suggest a model, explains each decision to the engineer, and can be switched off with one command.

> **Status: work in progress (TRP2 Week 1).** Nothing below is implemented yet unless [plan.md](plan.md) ticks it. Known limitations are in [KNOWN_GAPS.md](KNOWN_GAPS.md).

## Pinned platform

| Component | Version | Status |
|---|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.8.0` | chosen; container image not built yet |
| Harbor | `harbor==0.28.0`, built-in `pi` agent adapter | chosen; not installed yet |
| Node.js | 22.x (Pi requires ≥ 22.19.0) | |

## Install and run

_To be written. The final version gives one command that installs the plugin into the pinned Pi, and one command that runs a configuration (A, B or Best) through Harbor on a list of task ids._

## Safety

Pi has no permission prompts, and extensions run with full access to the machine. **Pi runs only inside the Docker container** in this repository. Keys are passed with `--env-file .env` (git-ignored, see `.env.example`) and never live in the host shell.

## Repository map

| Path | Purpose |
|---|---|
| `plan.md` | Living plan and master checklist |
| `KNOWN_GAPS.md` | Every known gap or limitation |
| `interim/` | Interim submission: Sim Hours world, scenarios, sources (to come) |
| `PREDICTIONS.md` | Failure predictions, frozen at the interim deadline (to come) |

## Credits

None yet. Any forked code (for example from `pi-jev-router` or Pi's `examples/extensions/subagent`) will be credited here, with our own parts marked.
