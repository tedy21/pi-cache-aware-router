# Interview prep: five held-out decisions and where each claim stops

Any decision can be explained from its record with `npm run explain -- traces/heldout/Best/<task>.jsonl <seq>`. The five below are chosen to cover every rule that fired in the held-out Best runs, not drawn at random. Costs are list-price estimates; we paid $0.

## The 275 held-out decisions in one table

| Rule | Times | What it means |
|---|---|---|
| START | 5 | First call of each task: economy, medium effort |
| STAY-CONTINUATION | 269 | Later calls in the same prompt: stay, to keep the cache and earlier reasoning |
| FAILOVER | 1 | `copier-2646` #33: left NVIDIA after a 429, and Google refused the conversation |

## Five decisions

| Decision | Which model, and why | Staying vs the other model (estimate before the call) | What was reported |
|---|---|---|---|
| `olofk__fusesoc-776_interface` #1 | Nemotron. START: no signal yet, so the start tier | First call, so no previous model. Nemotron $0.000147, Hydrogen $0.003141 | 2,317 input + 171 output, $0.000196. Low because the estimate misses the system prompt and tools, and counts no output on a first call |
| `olofk__fusesoc-776_interface` #4 | Nemotron. STAY-CONTINUATION | Stay $0.000447 (2,838 tokens expected from cache), Hydrogen $0.013439 | 0 cached, $0.000601. A cache miss the estimator did not expect: "warm" is an assumption, not a guarantee |
| `olofk__fusesoc-776_interface` #20 | Nemotron. The engine advised one tier down after 19 clean turns; already on the lowest tier | Stay $0.000179, Hydrogen $0.022205 | 12,672 cached where we expected 14,022, $0.000263. 12,672 is exactly 6 blocks of 2,112 (F22) |
| `sigma67__ytmusicapi-909_interface` #40 | Nemotron. STAY-CONTINUATION. At #35 to #39 there were 2 to 6 failed commands in a row, enough for STEP-UP-FAILURES, but the stay rule is checked first (G-021) | Stay $0.001191, Hydrogen $0.152118 (about 128 times dearer) | 97,152 cached, $0.001166: 2% off. Estimates are good on long sessions |
| `copier-org__copier-2646` #33 | Hydrogen. FAILOVER: Nemotron was resting after the 429 at #32 | Stay $0.000220, switch $0.031725: 144 times dearer, never pays back. Lost: prompt cache, thinking blocks | HTTP 400, no usage. Gemini refused tool calls written by another model (F25). The run ended |

## The sub-task to show
`traces/demo/01a26b7c-a16b-77af-89c8-e028e06f6fa1.jsonl`: the child got only a 752-character spec, was routed by START, made 4 calls for $0.0010 at list prices, and the parent's next call still hit its cache. Say plainly that the prompt asked for it and that the answer was poor.

## Questions to expect

- **When does a switch pay?** Frontier to economy pays back at once with our prices: Nemotron's cold input ($0.07 per million) is below Hydrogen's cached input ($0.075). Economy to frontier never pays back in money; it is only worth it for quality. We never saw a successful switch in either direction.
- **What can the engine's answer do?** It is advice. It can change the model only when the cache is cold or a switch pays back, and never below the floor, which is applied after it.
- **Why did Best pass a task?** It ran Nemotron on every call of that task, so the pass cannot be credited to routing.
- **Where is the weakest claim?** Anything comparing with A. A completed 7 calls over five tasks before Google's 20-a-day limit (F21).
- **Which predictions came true?** S1 (a rate limit), in the demonstration session. The other four did not. Brier 0.0945. We missed the important one: Gemini refusing the conversation after our failover.
- **What does compaction do?** It rewrites the start of the conversation, so the next call is priced cold. Tested in code; no compaction happened in our runs, and our attempts to show one hit provider limits.
- **What did nobody ask about?** F21 (an undocumented daily limit), F22 (NVIDIA's 2,112-token cache blocks) and F25 (Gemini refusing another model's tool calls). Evidence in `docs/experiments/2026-12-12-provider-runs.md`.
- **What would change first?** Retry a 429 on the same model before failing over; let the step-up rules fire between tool calls; check that the target model accepts the history before switching. Each is a new policy version, then a new run.

## Module walk-through

- `src/index.ts`: the only file that touches Pi. Registers `copperline/auto`, `/route` and the sub-task tool; writes traces and receipts.
- `src/session.ts`: per-task state. Builds the engine and policy inputs for each call and joins the reported usage afterwards.
- `src/engines/`: advice. `rules.ts` uses keyword hints and run signals; `logistic.ts` has hand-set weights, not trained.
- `src/policy/decide.ts`: the decision. Rules in a fixed order, one rule id per decision. `errors.ts` and `trackers.ts` drive FAILOVER and LATENCY-TARGET.
- `src/cost/estimator.ts`: stay and switch prices before each call.
- `src/signals/collector.ts`: failed commands, failing tests, repeated edits, paths touched.
- `src/subtask/`: written spec, child Pi process, usage added back.
- `src/trace/`: record schema, writer, audit, explanation, published held-out copies.
- `src/results/`, `src/failures/`: RESULTS.md and FAILURES.md from the run files.
