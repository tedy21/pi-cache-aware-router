# T21: `/route`, `/route off`, `/route pin` and the per-task receipt, in the container (2026-12-11)

**Goal:** show inside Pi 1.8.0 that one command turns routing off, that `/route` explains decisions in plain words, that `/route pin` accepts only allowed models, and that a receipt file (model mix, cost, cache hit rate, labelled pinned-A estimate) is written per task (BRIEF R7).

**Setup:** image `pi-router-dev:1.8.0`, Pi in **RPC mode** through `scripts/pi-docker.sh` (now attaches piped stdin with `-i`), policy 1.1.0 / prices 2026-12-09, engine `rules`, **no provider keys**. Driver: `scripts/route-integration.py` (exit 0 = all checks pass). It sends, one at a time: `/route`, a prompt, `/route off`, a prompt, `/route pin openai/gpt-9`, `/route`, `/route receipt`, then closes stdin (orderly shutdown).

```
$ scripts/route-integration.py
PASS /route before any call says so
PASS /route off confirms the off model
PASS /route pin refuses a model the policy does not allow
PASS /route explains both decisions in plain words
PASS /route receipt shows the labelled pinned-A estimate and the file
PASS one trace file for this session (1)
PASS decision rules are START then OFF
PASS START on the start model, OFF on the off model
PASS the OFF record carries mode off
PASS receipt file written at shutdown
PASS receipt: pinned-A labelled estimate, mode off at the end
PASS receipt: 2 decisions, 0 switch(es)
ALL PASSED
```
What the engineer saw for `/route` (notify event):
```
Routing off · policy 1.1.0 · engine rules
2 calls, 0 switches. Latest 2:
#1 on openrouter/nvidia/nemotron-3.5-lightning:free (medium) by START: First call: start tier economy, effort medium. [engine advised economy, E-NO-EVIDENCE, confidence 0.5] → error
#2 on google/gemini-4-hydrogen (medium) by OFF: Routing is off: google/gemini-4-hydrogen. [engine advised economy, E-NO-EVIDENCE, confidence 0.5] → error
```
Receipt written at shutdown (`.sandbox/.router/traces/01a266b7-1bd9-7115-9965-d5742089398c.receipt.txt`):
```
Receipt for task 01a266b7-1bd9-7115-9965-d5742089398c (policy 1.1.0, prices 2026-12-09, engine rules, routing off)
Calls: 2 decisions, 0 completed, 2 errors, 0 route failures; 0 model switches
Model mix:
  google/gemini-4-hydrogen [frontier]: 1 calls, cache hit n/a, actual $0.0000, reference $0.0000
  openrouter/nvidia/nemotron-3.5-lightning:free [economy]: 1 calls, cache hit n/a, actual $0.0000, reference $0.0000
Total: cache hit n/a, actual $0.0000, reference $0.0000 (list prices 2026-12-09)
Pinned-A ESTIMATE (google/gemini-4-hydrogen): $0.0000. The token counts this task actually used, repriced at A's list prices. Not a measurement: A would have written different answers, taken a different number of turns, and kept its cache where the router switched. The measured comparison is the A runs in RESULTS.md.
Rules that decided: OFF x1, START x1
```
All costs are $0 and cache hit is n/a because no call reached a provider (no keys); the numbers are checked by hand in `test/route-command.test.ts`.

## Findings
| # | Finding | Evidence |
|---|---|---|
| F10 | Pi's `previous` names only the latest **successful** response. After a failed call, the next decision has no previous model, so moving to another model there is (correctly) not a switch: nothing was cached, nothing is lost. `switched` and the receipt's switch count therefore count only switches away from a model that answered | observed (this run): OFF call after a failed START call has `previous: null` |
| F11 | In RPC mode, extension commands run at once (`disposition: "handled"`) and `ctx.ui.notify` reaches the client as an `extension_ui_request` on stdout; closing stdin runs `session_shutdown`, where the receipt is written | observed (this run); doc rpc.md, rpc-commands.md |

Not yet observed: a receipt with real usage and cache hits (needs keys: T05).
