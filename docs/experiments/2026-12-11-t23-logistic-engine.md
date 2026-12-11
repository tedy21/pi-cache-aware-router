# T23: logistic engine (E-B) behind the same interface, swapped by config only (2026-12-11)

**Goal:** show that the second engine runs inside Pi 1.8.0 when only `engine:` in policy.yaml changes (BRIEF R2), and that its advice is explained in the trace.

**Setup:** image `pi-router-dev:1.8.0`, policy 1.1.0 copied to `.sandbox/policy-logistic/` with the single line `engine: rules` → `engine: logistic`, `ROUTER_POLICY_DIR=/workspace/policy-logistic`, **no provider keys**, weights = `src/engines/logistic-weights.json` v1 (**prior, not trained**).

```
$ ROUTER_POLICY_DIR=/workspace/policy-logistic scripts/pi-docker.sh -e /opt/router/src/index.ts --model copperline/auto -p "Refactor the parser module."
Virtual model copperline/auto routed to google/gemini-4-hydrogen, which has no credentials.
```
Trace `.sandbox/.router/traces/01a266c5-3014-70f1-a8ac-51b89e1d09d7.jsonl`:
```
plugin_loaded  schemaVersion 4, engine "logistic"
decision       engine.output {"tier":"frontier","thinkingLevel":"high","confidence":0.67,"rule":"LOGISTIC",
                              "why":"p(trouble)=0.67 [prior; hardHint +1.50]: one tier up"}
               policy.rule COLD-CACHE → google/gemini-4-hydrogen; engine.inputs.signals.turnsTotal 0
```
p = sigmoid(-0.8 + 1.5) = 0.67 (first call: no context size, so logContext = 0), as computed by hand.

Training on what we have:
```
$ npm run train:logistic
7 trace files, 0 decision records (schema >= 4), 0 examples (0 with trouble in the next 2 turns).
Not enough evidence to train: 0 examples (0 with trouble, 0 without); need >= 40 and >= 5 of each. The prior stays.
```
(exit 1, weights file unchanged). The training path is unit-tested on traces made by the real `RouterSession` (`test/logistic-engine.test.ts`).

## Findings
| # | Finding | Evidence |
|---|---|---|
| F12 | Swapping engines is one line of policy.yaml; Pi loads the weights file from the read-only mount (`import.meta.url` path) | observed (this run) |

Not yet done: training on real tuning traces (needs keys; plan T25).
