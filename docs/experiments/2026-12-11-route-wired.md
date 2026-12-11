# Engine + policy + signals wired into route() (2026-12-11)

**Goal:** show that, inside Pi 1.8.0, every routed request now goes signals → estimate → engine advice → policy decision, and that the decision record (trace schema v3) holds both the advice and the rule that decided, with no prompt text.

**Setup:** image `pi-router-dev:1.8.0`, `scripts/pi-docker.sh`, policy 1.1.0 / prices 2026-12-09, `engine: rules`, **no provider keys**.

```
$ scripts/pi-docker.sh -e /opt/router/src/index.ts --model copperline/auto -p "Refactor the parser module."
Virtual model copperline/auto routed to google/gemini-4-hydrogen, which has no credentials.
```
Trace `.sandbox/.router/traces/01a266ac-c59f-76a8-be24-2839cd5c7918.jsonl` (abridged):
```
plugin_loaded  schemaVersion 3, engine "rules", policy 1.1.0, defaultModel openrouter/nvidia/nemotron-3.5-lightning:free
decision       engine.inputs.taskHints ["hard:refactor"]
               engine.output {"tier":"frontier","thinkingLevel":"high","confidence":0.6,"rule":"E-HARD-TASK"}
               policy {"rule":"COLD-CACHE","blockedBy":[],"state":{"currentTier":null,"cacheCold":"first_call",
                       "task":{"switches":0,"turnsSinceLastSwitch":null,"referenceCostUsd":0},"coolingDown":[],"slow":[]}}
               chosen google/gemini-4-hydrogen, thinkingLevel high; outcome "error" (no credentials)
```
The word "parser" from the prompt appears nowhere in the trace; "refactor" appears only as the hint id `hard:refactor` and in the rule's `why`.

## Findings
| # | Finding | Evidence |
|---|---|---|
| F9 | The routed path works in Pi: the prompt became a hint id, the engine advised frontier, and the policy followed the advice on the cold first call (COLD-CACHE); without the hint the same call starts on economy (START, unit test) | observed (this run) + `test/session.test.ts` |

Unit tests: `test/session.test.ts` drives the whole loop with a test policy: START effort, COLD-CACHE on a hard first call, STEP-UP-FAILURES from two failed bash turns then COOLDOWN, FLOOR-SENSITIVE from a `payments/` read mid-turn, STAY-CONTINUATION, compaction → COLD-CACHE step-down, engine error recorded, reference cost summed, FAILOVER up, and a loud route_failed when no healthy model is left.
Not yet observed: a multi-call run with real tool calls (needs keys: T05).
