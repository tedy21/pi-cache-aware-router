# plan.md — TRP2 Week 1: The Routed Harness (Copperline)

> **This file is the gate for all work.** Before starting any task: find its ID here, re-read its requirement and Definition of Done (DoD), and set it to `WIP`. When it finishes: run the verification, record the evidence, set it to `DONE`, and add a line to the Log (§12).
> A task with no ID here is either added to this plan first or not done at all.
>
> Done / not done is tracked **only** in the Master Checklist below; the tables hold the details.
> Evidence: **[doc]** official docs · **[run]** our own observation · **[assume]** unverified, so it must not appear in any graded claim

Source documents (local copies, do not commit if the repo is public): `docs/brief/`
- **BRIEF**: *The Routed Harness (brief).pdf*. Requirements R1–R9 and the eval protocol.
- **INTERIM**: *A World Where Routing Fails.pdf*. Interim deliverables and rubric.
- **FINAL**: *Codebase Submission and Rubric.pdf*. Final deliverables D1–D10, rubric, gates.

---

## ✅ MASTER CHECKLIST (single source of truth for "done / not done")

> Tick `[x]` only when the **DoD is verified** and evidence is linked after `→`. Partly done = leave `[ ]` and write `(WIP: …)`.
> `⛔` = blocked (reason in brackets). Details of each item are in the sections referenced.

**Progress:** Discovery 6/6 · Interim 7/15 · Router 4/8 · Eval 0/6 · Final docs 0/6 · Requirements 0/9 · Experiments 0/6 · Gates 0/7

### Phase 0 — Discovery (Tue 12-08)
- [x] D-0.1 Inspect repo + host tooling → §5
- [x] D-0.2 Read Pi 1.8.0 extension / virtual-model / session / usage docs → §6
- [x] D-0.3 Inspect Harbor 0.28.0 wheel; find `pi` adapter → §5
- [x] D-0.4 Read Brief, Interim and Final PDFs; copy to `docs/brief/` → §3, §4
- [x] D-0.5 Check machine limits (disk 15 GB free, RAM 15 GB, 8 CPU) → §5
- [x] D-0.6 Write plan.md with traceability, rubric map, risks → this file

### Interim path (due Wed 12-09 20:00 UTC) — details §9 Day 1–2
> **Interim is a separate milestone (user, 12-08).** Until Wed 20:00 UTC: no further router code. Work order: **T10 world → T11 scenarios → T14 predictions → T12 Admission → T13 plays → T15 submit.** The world describes the router *as designed* (plan §8); its policy rules and rule ids become the spec for T16–T21, and each scenario becomes a test case for the final (Phase 5). T05/T08 (real calls, experiments) slot in as soon as keys exist; they strengthen realism but do not block writing.
- [ ] T01 Provider pool + budget decided (≥2 providers, expensive ≥3× cheap, prices cited) (WIP 12-09: recommendation in `docs/MODEL_CHOICE.md`: A = Gemini 4 Hydrogen direct, B = Nemotron 3.5 Lightning `:free` via OpenRouter, gap ≥21× in / ≥37× out; Ultra as B rejected because its gap is 2.0–6.0× depending on host. Architecture in `docs/ARCHITECTURE.md`. Waiting on: user creates keys + approves the pair; OpenRouter 50 req/day is the binding limit)
- [x] T02 `git init`, `.gitignore`, README stub, KNOWN_GAPS.md stub, first commit → commit `7ef545a`; tree clean; `.env`, `docs/brief/`, `week1/` verified ignored
- [x] T03 TS strict scaffold + vitest + eslint/prettier; `npm run check` green → `npm run check` passes; planted bug probe caught by tsc (TS2322) and eslint (no-floating-promises)
- [x] T04 Dockerfile with Pi 1.8.0; `docker run … pi --version` = 1.8.0 → `docker/Dockerfile`, `scripts/pi-docker.sh`; verified: version 1.8.0, user `node` (uid 1000), CapEff 0, 0 key-like env vars without `.env`, `src` mount read-only, repo `.env` not visible
- [ ] T05 One real Pi call per provider in the container; usage has cache fields ⛔ [T01]
- [x] T06 Caching docs (Anthropic, OpenAI) → TTL, read/write multipliers, min tokens in `interim/SOURCES.md` → 30 mechanisms (M1–M30) with alias + evidence level; price snapshot; brief's example checked (holds for Opus/Sonnet 5.5 only); OpenRouter caching + limits added
- [x] T07 Skeleton router `copperline/auto` loads in the container; writes `plugin_loaded` + decision traces → `src/` (7 modules), 35 unit tests green; container smoke test `docs/experiments/2026-12-08-t07-skeleton-smoke.md` (Pi lists `copperline/auto`, `plugin_loaded` with Pi 1.8.0, decision record with outcome `error` for a model without credentials). First observed Pi behaviour: F4
- [ ] T08 Experiments E1–E4 run and logged in `docs/experiments/` ⛔ [T05]
- [x] T09 Sim Hours access + authoring docs + Admission criteria ✅ 12-08: MCP `swan` connected (assignment-scoped). Admission = 6 checks: schema+lints · oracle 5× (diagnostic evidence must differ from the no-fault world, else `symptom_not_in_evidence`) · no-op no drift · baselines fail · REST/MCP scores match · no sealed string leaks. Rules: world id `software/<slug>`, must use ≥1 `software/` composed component (units-only = saved as data-platforms!), 64 KB per MCP request, due-date sweep auto-submits what exists. Library fits us: `software/task-runner` (fault prompt_prefix_changed→S1), `model-router` (fallback_ignores_floor / policy_field_renamed→S3, per_process_budgets), `llm-provider` (usage_fields_renamed, rate_limit_cut, overloaded), `usage-meter` (cached_field, double_counts→S4). Draft core world `software/copperline-router` validated 0 issues (not saved yet). ⚠️ `Start simulation` = 2 attempts only.
- [x] T10 World saved on Sim Hours ✅ 12-08: `software/copperline-router` v0.1.0, hash `sha256:434b3142cee4c5a777f945a9e73fd6e92d260c504fdbbd3d4d42ef207e5bc5aa`, stored as world.v2, 0 issues, 0 warnings (strict validate, exact published pins). 11 components (8 `software/` composed + 3 units), 5 connectors. Model ids + prices cross-checked against SOURCES §2 and Pi 1.8.0 catalog (`pi-ai/dist/providers/data/{anthropic,openai}.json`). Config copy: `interim/world/copperline-router.world.json`. Not submitted/published (draft only).
- [ ] T11 5 scenarios written (≥1 plugin, ≥1 Pi/provider, ≥1 based on our own observation)
- [ ] T12 Import & check → ≥3 admitted (aim for 5) → `interim/ADMISSION.md` (WIP 12-09: first UI Check of S1/S3/S4 = **admission failed** on all three: `no_symptom_checks` (answer keys have no fix checks) + `sealed_string_in_tool_result`. MCP `scenario_check` cannot compile our v2 world (reads it as v1: `world_v1_not_v2`), so checks run only via the Project card. Blocked on: which grader check kind works on `software/` composed components) (WIP 12-09 (c): **unblocked** by moving faults to the v0.2.0 world's units. All three now in admission with unit faults on `router-dispatch`: S3 v2.0.0 `renamed-field-read-as-default` (recheck after an engine-restart error), S1 v2.0.0 `rate-limit-per-process` (fix check `deliveries_complete`), S4 replaced by `key-that-stayed-behind` v1.0.0 `stale-credential-cache` (F3/F4-based). Old `routing-doesnt-pay` left unchecked)
- [ ] T13 Plays (ours + baseline agent) → `interim/PLAYS.md`
- [ ] T14 `PREDICTIONS.md` with reasons tied to named plugin rules / runs; real spread (WIP 12-09: drafted S1 0.40 / S3 0.10 / S4 0.05 from `src/` features + F3/F4; S1/S4 rows provisional until their scenarios are rebuilt)
- [ ] T15 Commit, tag `interim`, push, submit link + commit hash

### Router build (Thu 12-10) — details §9 Day 3–4
- [x] T16 Types + config loader with schema validation (policy.yaml, models + prices) → `policy/policy.yaml` v1.0.0 + `policy/prices.yaml` 2026-12-09; `src/policy/{schema,load}.ts` (TypeBox shape check with unknown keys rejected, then meaning checks: tiers ↔ prices ↔ off model ↔ floor tier, prices version match, rules that could never fire); 23 tests in `test/policy.test.ts`, `npm run check` green (57 tests); container: policy loads, start model routed, `plugin_loaded` carries policy sha256 = host hash, misspelt rule id stops the router → `docs/experiments/2026-12-11-t16-policy-loader.md`
- [x] T17 CostEstimator + tests (warm/cold, write premium, TTL, compaction reset, brief's 60k example) → `src/cost/estimator.ts` (pure); brief's example reproduced exactly (stay 3,000 / switch 15,000 token-equivalents, 5× dearer, break-even after 5 calls); cold reasons first_call / idle_past_ttl (from request start, M3) / compacted / effort_changed / model_changed; wired into every decision record (`estimate.{current,shape,shapeSource,stay,switches}`) + `session_compact` hook; 26 new tests, `npm run check` green (83); container trace shows the estimate → `docs/experiments/2026-12-11-t17-estimate-in-trace.md`. Real pair: A→B step-down pays at once (B cold $0.07/M < A warm read $0.075/M); B→A step-up on a warm 60k prefix = 150× dearer call
- [x] T18 PolicyEngine with rule IDs + one test per rule + injection test → `src/policy/decide.ts` (pure `decide(policy, input)`: fixed order OFF/PIN → FAILOVER → FLOOR-SENSITIVE → STAY-CONTINUATION → MAX-SWITCHES → COOLDOWN → STEP-UP-* (CEILING-TASK, LATENCY-TARGET) → COLD-CACHE → STEP-DOWN-CLEAN → SWITCH-PAYBACK → STAY-DEFAULT; each decision names one rule + `blockedBy`), `src/policy/trackers.ts` (FAILOVER cooldown, LATENCY-TARGET skip); `test/decide.test.ts` 36 tests, an afterAll check fails unless every one of the 16 rule ids is produced by a test (mutation-checked); injection test: engine fully persuaded at a cold point still cannot go below the payments floor, and `PolicyInput` has no field for text (`@ts-expect-error`). Policy bumped to 1.1.0. Not yet wired into `route()`: needs T19 signals (paths touched) and T20 engine
- [x] T19 SignalCollector (≥2 step-up signals) + explicit step-down rule + tests → `src/signals/collector.ts` (no Pi imports): failed commands in a row (bash/powershell `isError`), failing tests per turn (test-runner pattern + failure), repeated edit region (path + 20-line bucket from `edit` `firstChangedLine`; `write` = whole file), clean turns (STEP-DOWN-CLEAN evidence), paths touched (file tools → file, folder tools → folder/, shell words → folder/, over-matching on the safe side). Wired to `tool_execution_start/end` + `turn_end` (read-only); snapshot written as `engine.inputs.signals` in every decision record. 30 new tests incl. collector → `decide()` end to end (STEP-UP-FAILURES, STEP-UP-REPEAT, FLOOR-SENSITIVE); tests caught 2 false positives in the test-runner pattern (`pytest.ini`, `pytest-cov`), fixed. `npm run check` 149 green; container loads, record shows empty signals (no keys = no tool calls). Not observed with real tool calls yet
- [x] T20 RulesEngine (E-A) + tests → `src/engines/{engine,hints,rules,index}.ts`: one `Engine` interface (`recommend(EngineInput) → Advice` = policy `Recommendation` + engine rule id), `createEngine(policy)` picks by `engine:` (logistic throws `EngineNotAvailableError` until T23). EngineInput has no text and no paths: task text arrives only as hint ids from a fixed keyword list (`hard:*`, `easy:*`). Engine rules, first match wins: E-TROUBLE (1 failed cmd / failing test in last 3 turns / region re-edited in 2 of 6 → one tier up, effort high) → E-CLEAN-RUN (≥4 clean turns → one tier down, conf 0.5+0.05·n ≤0.9, −0.25 on a hard task) → E-HARD-TASK (top tier, high) → E-EASY-TASK (lowest, low) → E-NO-EVIDENCE (current/start tier). `test/rules-engine.test.ts` 29 tests (afterAll fails unless all 5 engine rule ids fire; mutation-checked) incl. engine → `decide()`: injection text moves advice to economy, payments floor holds on first call and at a cold point; hard task with 6 clean turns blocked by STEP-DOWN-CLEAN confidence; `test/engine-contract.test.ts` 5 property checks over a 432-input grid, `describe.each` over engines (T23 adds logistic there). `npm run check` 183 green. Wired into `route()` the same day (log 12-11 (f))
- [x] T21 `/route`, `/route off`, `/route pin`, per-task receipt (pinned-A estimate labelled) — container integration test → `src/ui/route-command.ts` (pure: `parseRouteArgs` off/on/pin/receipt/help, pin only allowed models; `explainDecisions` = mode + counts + latest 5 decisions: model, effort, rule, blockedBy, why, engine advice, outcome), `src/receipt.ts` (pure `buildReceipt` from decision records: calls by outcome, switches, rules that decided, model mix with cache hit rate, actual (Pi catalog) vs reference (prices.yaml) cost, `pinnedAEstimate` labelled `estimate` with its method; `writeReceipt` → `<traceDir>/<session>.receipt.{json,txt}`), `/route` registered in `index.ts` (notify in UI/RPC, stderr in print mode), receipt written at `session_shutdown` and on session change. Mode lives on `RouterSession` (takes effect next call, OFF/PIN still lose to FLOOR-SENSITIVE). 24 new tests (receipt numbers by hand), `npm run check` 214 green. Container: `scripts/route-integration.py` drives Pi in RPC mode, 12/12 checks pass → `docs/experiments/2026-12-11-t21-route-command.md` (F10, F11)
- [ ] T23 LogisticEngine (E-B), training script + weights committed; same suite passes on both engines (WIP 12-11: engine built and swappable by `engine: logistic` → `src/engines/logistic.ts` (8 features in [0,1], p(trouble in next turns) → up ≥0.6 / down ≤0.25, fixed guard: no step-down while a failure is live), `src/engines/logistic-weights.json` v1 **prior, not trained** (hand-set to mirror the rules engine; note's numbers unit-tested), `src/engines/train.ts` + `scripts/train-logistic.ts` (`npm run train:logistic`; label = trouble in next 2 turns; refuses <40 examples or <5 per class). Both engines pass `test/engine-contract.test.ts`. Trace schema v4 (`signals.turnsTotal`). `npm run check` 237 green. Container: logistic engine loads, advice explained in trace → `docs/experiments/2026-12-11-t23-logistic-engine.md` (F12). Remaining: train on tuning traces (T25, needs keys))
- [x] T24 Sub-task routing (fresh context + written spec, `appendUsage`) visible in a trace (12-12: `routed_subtask` tool, same `decide()` as a fresh first call, child `pi -ne --no-session`, `subtask` record schema v6, offered only on `copperline/auto` (A/B stay plain Pi, F20). Container shows the tool offered; a model using it needs keys → `docs/experiments/2026-12-12-t24-subtasks-and-f18.md`)

### Evaluation (Thu–Sat) — details §9 Day 3–5
- [~] T21b Failover by error class + several keys. **Part 1 done 12-12** (policy 1.2.0, trace v5): `src/policy/errors.ts` classes 413/429/auth/5xx/other from Pi's error text; 413, 429 and auth rest the model after 1 error (600/60/3600 s), 5xx and other after 2 (60 s); `errorClass` in every record; tests + container check → `docs/experiments/2026-12-12-t21b-error-classes.md`. **Part 2 open:** extra keys as extra Pi provider ids (`pi.registerProvider`) in the same tier (G-017). Original scope: classify the failed call (413 too big → switch provider at once, no retry; 429 limit → Pi's backoff, then next key; 503 overloaded → retry, then other key) from `request.failed` on `retry` routes; extra keys = extra Pi provider ids (key aliases) in the same tier (Gemini keys from different projects: quota is per project; OpenRouter: extra keys do not raise limits, spread across models); record error class + key alias in each decision; policy FAILOVER params per class; tests + container check. Before T22
- [x] T22 Harbor 0.28.0 pinned; custom agent adds `--extension`; `plugin_loaded` seen in a Harbor run (12-12: `harbor_agent/copperline_pi.py` subclasses Harbor's `pi` adapter, Pi 1.8.0; keyless run `t22-plugin-smoke-3` on `BerriAI__litellm-14715` returned `plugin_loaded` + 1 decision in `agent/copperline-traces/` → `runs/harbor-smoke/`, `docs/experiments/2026-12-12-t22-harbor-plugin.md`; `scripts/harbor-run.sh <A|B|Best> <task> <tune|heldout>`. A keyed run is still to be seen)
- [~] T25 Tuning: one task only (`BerriAI__litellm-14715`, policy 1.3.0): A and Best reward 0.0, B killed after 244 completed calls. No engine comparison; Best = `rules` by decision, not by evidence (KNOWN_GAPS G-001, G-024)
- [x] T26 HELDOUT.md committed unchanged (`aefe858`, sha256 `67df8cfe484add7b7b9b043d36e62d5f6f7839957600b440af3deba82bf4ad6a`); policy 1.3.0 frozen by hash in every held-out trace, committed after the runs (G-029)
- [x] T27 A, B, Best run on every held-out id (12-12, 15 of 15) → `runs/heldout/`, `traces/heldout/Best/`. All A runs and 2 B runs were cut short by provider limits (G-022, G-023)
- [x] T28 `scripts/results.ts` generates RESULTS.md; fails on any missing cell (12-12: `npm run collect -- jobs/<job>` copies a Harbor job into `runs/<purpose>/<config>/<task>/<stamp>/` (refuses on any .env value or key-shaped text, never overwrites); `npm run results [-- --check]` computes every BRIEF figure from Pi's session file + Harbor result for A, B and Best alike, first attempt in which the agent ran counts, fails on missing cells / missing session / unpriced model / >1 policy version. Synthetic-input tests `test/results.test.ts`. Today: exits 1 listing all 15 missing cells)
- [x] T29 FAILURES.md + Brier score 0.0945 from 439 records; part (b) ruling in `docs/failures-adjudication.json`; misses explained in `docs/failures-notes.md`

### Final documents (Sat 12-12 20:00 UTC)
- [x] T30a DESIGN.md (≤2 pages, all D3 items) (12-12: cut from 3 to 2 pages, checked by printing to PDF at A4 and US Letter, 11 pt; every D3 item kept)
- [x] T30b POLICY.md (versioned, non-engineer readable) matches the policy file and the code (12-12: `test/policy-doc.test.ts` checks ids, settings, models, version; policy 1.2.1 records the F18 fix)
- [x] T30c README.md: one install command, one Harbor run command, versions, credits (12-12: repo is a Pi package (`pi.extensions`), `pi install` checked from a local copy in a fresh container; the git form `pi install git:…@final` is checked only after the tag is pushed; `scripts/harbor-run.sh <A|B|Best> <tune|heldout> [ids…]` runs a list and collects each job)
- [x] T31 CLAIMS.md, KNOWN_GAPS.md and MEMO.md written from the original held-out runs
- [~] T32 Explain-back: `docs/interview-prep.md` covers five held-out decisions and every rule that fired; `npm run explain` prints any other. Owner walk-through still to do
- [ ] T33 Final commit, tag `final`, submit

### Requirement sign-off (tick only when the "Verify" column in §3a passes)
- [ ] R1 Policy separate; floors can't be lowered by task text
- [ ] R2 Two engines, swap by config, ≥1 no-LLM
- [ ] R3 Every switch priced before; estimate + actual logged
- [~] R4 Two routing levels (per-call + sub-task) (both built; sub-task not yet seen used by a model)
- [ ] R5 Context integrity; compaction = cache reset; no request rewriting
- [ ] R6 ≥2 run signals step up; explicit step-down
- [ ] R7 Decision record, `/route`, receipt, one-command off
- [ ] R8 JSONL trace per decision with all fields
- [ ] R9 Pi + Harbor + adapter pinned; next-call model-change test recorded; plugin seen in Harbor trace

### Experiments — details §7
- [ ] E1 Model change takes effect at next LLM call? (WIP: `route()` confirmed to run before a request; next-call timing needs keys)
- [ ] E2 What a switch loses (cache, thinking blocks)
- [ ] E3 Compaction resets cache?
- [ ] E4 Effort change keeps cache?
- [ ] E5 Reported cost vs price sheet
- [ ] E6 Observed cache TTL (optional)

### Gates (re-check before each submission — §2)
- [ ] G1 ≥3 scenarios admitted
- [ ] G2 PREDICTIONS.md committed + tagged before Wed 20:00; untouched after
- [ ] G3 Every number in RESULTS/CLAIMS/MEMO traces to a file in `runs/` or `traces/`
- [ ] G4 RESULTS.md has every original held-out id × {A, B, Best}. Any post-fix Best rerun is separate and labelled, with the change and reason; never replace originals. CLAIMS.md and MEMO.md rest on originals.
- [ ] G5 KNOWN_GAPS.md lists every gap we know of
- [ ] G6 No router code mutates requests outside sub-tasks (test exists and passes)
- [ ] G7 No secrets in repo, traces, or git history (`git log -p | grep -i key` clean)

---

## 1. Deadlines and time budget (now: Tue 2026-12-08 12:00 UTC)

| Milestone | Due (UTC) | Weight | Hours left |
|---|---|---|---|
| **Interim**: Sim Hours world + ≥3 admitted scenarios + PREDICTIONS.md | **Wed 12-09 20:00** | 30% | ~32 h |
| Held-out list shared by the program team | Fri 12-11 (time TBC) | — | — |
| **Final**: plugin repo + A/B/Best on the held-out tasks | **Sat 12-12 20:00** | 70% | ~104 h |

**The compute budget sets the schedule.** One SWE-rebench task takes 10–30 min [BRIEF]. Three configurations × N held-out tasks × ~20 min is about **N hours of wall-clock time for N tasks** at 3 in parallel. This machine has 15 GB RAM (4 GB per task means at most ~3 in parallel) and **15 GB of free disk against the 30 GB the brief recommends**. So Harbor and the plugin must be proven on tuning tasks **before Friday**, ready to start held-out runs the moment the list arrives.

---

## 2. Grading gates (lose these and nothing else matters)

| Gate | Source | Our guard |
|---|---|---|
| A scenario that does not pass Admission scores **0**; fewer than 3 admitted caps every row at 3 | INTERIM | Write 5 scenarios, so that 3+ get admitted; import early, not at 19:00 |
| PREDICTIONS.md is read **as committed at the interim** | FINAL | Commit and tag `interim` before 20:00 Wed; never edit it afterwards |
| A number with no run file or trace behind it scores 0; **a fabricated number disqualifies** | FINAL | Every figure in RESULTS/CLAIMS/MEMO is produced by a script from `runs/` + `traces/` |
| RESULTS.md missing an original held-out id/config cell scores 1 | FINAL | Preserve original A/B/Best results as primary results from HELDOUT.md × {A,B,Best}; fail on missing cells. Any Best rerun after a router fix is a separate labelled result with the change and reason. Never replace original runs; CLAIMS.md and MEMO.md rest on original runs. |
| A gap that grading finds and KNOWN_GAPS.md does not disclose **caps every row at 3** | FINAL | Keep KNOWN_GAPS.md from day 1; add to it the moment we notice a gap |
| An interview answer that contradicts code or traces takes the lower score; code you can't explain scores 1 | FINAL | Small code; owner walk-through of each module (§11 "Explain-back") |
| Plugin rewrites the request outside sub-tasks scores 1 on context integrity | FINAL | **No** `before_provider_request` / `context` mutation anywhere in the router; a test asserts the handlers are read-only |

---

## 3. Requirement traceability matrix

Every row is checked by the grader. "Where" = the file that implements it; "Verify" = how we prove it.

### 3a. Plugin requirements (BRIEF R1–R9)
| ID | Requirement | Where (planned) | Verify |
|---|---|---|---|
| R1 | Policy separate from engine; one non-engineer-readable file: allowed models, cost ceiling per task, latency target, min tiers for `payments/`, `auth/`, step-up, step-down, no-switch rules; **task text can never push below a floor** | `policy/policy.yaml`, `src/policy/` | Unit tests: an engine recommending below a floor is overridden; an injected sentence cannot lower the tier; every POLICY.md rule ↔ one code branch ↔ one test |
| R2 | ≥2 engines behind one interface, swappable by config only; ≥1 with no LLM | `src/engines/rules.ts`, `src/engines/logistic.ts` | Same test suite runs against both engines; swapping changes only `engine:` in config |
| R3 | Every switch priced **before** it happens: stay vs switch from prefix size, cache warmth (time since last call vs TTL), prices incl. write premium; log the estimate; after the call log the reported cached/uncached tokens | `src/cost/estimator.ts`, trace fields `estimate.*`, `actual.*` | Unit tests with worked examples (incl. the brief's 60k example); trace replay compares estimate vs actual |
| R4 | Two routing levels: between LLM calls, and sub-tasks with fresh context + written spec; state the context and cost of each | `route()` virtual model; `src/subtask/` (from Pi's `subagent` example) | Trace shows both levels; sub-task usage recorded via `pi.appendUsage` |
| R5 | Context integrity: know what a switch loses (thinking blocks dropped, tool/reasoning formats); compaction = cache reset; assemble context **only** in sub-task specs | `src/signals/compaction.ts` (sets `cacheWarm=false`), DESIGN.md | Experiment E3 (compaction) + E2 (thinking blocks) recorded; test that no handler mutates requests |
| R6 | ≥2 run signals to step up (failed command, failing tests, repeated edit region, no-progress turns); an explicit step-down rule | `src/signals/` | Unit tests per signal; scripted session triggers a step-up in a trace |
| R7 | Short record per decision; `/route` explains the latest decisions in plain words; **receipt per task** (model mix, cost, cache hit rate, *estimated* cost pinned to A's model, labelled as an estimate); **one command** turns routing off → single pinned model | `src/ui/route-command.ts`, `src/receipt.ts` | Integration test in the container: `/route`, `/route off`, receipt file written |
| R8 | One JSONL record per decision: engine inputs+output, policy rule fired, stay+switch estimates, actual usage, task outcome | `src/trace/` + versioned schema | Schema validation test; replay script can re-run a new policy over old traces |
| R9 | Pinned Pi version; test whether a model change during a run takes effect at the next LLM call and record how; Harbor version + adapter; a trace proving the plugin loaded in a Harbor run | `README.md`, `DESIGN.md`, `docs/experiments/` | Experiment E1; Harbor run with a `plugin_loaded` trace record |

### 3b. Final deliverables (FINAL D1–D10)
| ID | File | Must contain |
|---|---|---|
| D1 | `README.md` | **One** install command into pinned Pi; **one** command to run a config through Harbor on a task-id list; Pi/Harbor/adapter versions; credit for forked code, own parts marked |
| D2 | `POLICY.md` + policy file | All R1 rules, a **version number**, readable by a non-engineer |
| D3 | `DESIGN.md` (**≤2 pages**) | Engines + interface; routing levels + context; switch-cost model; what each switch loses; compaction handling; next-call model-change test |
| D4 | `HELDOUT.md` | Shared list, **unchanged** (commit as received, record its hash) |
| D5 | `runs/` | Harbor output of A, B, Best on every held-out id: test result, provider-reported usage, receipt (Best) |
| D6 | `traces/` | One JSONL record per decision in the Best runs |
| D7 | `RESULTS.md` | Original held-out A/B/Best results: passed/total; cost per passed task split cached-in/uncached-in/output; cache hit rate; median latency per call; wall-clock per task; switches; **say plainly where Best did worse than A**. If Best is rerun after a router fix, add a separate labelled result (e.g. "Best, after fix"), state what changed and why, and preserve originals unchanged. Claims and memo rest on original runs. |
| D8 | `FAILURES.md` | Every plugin failure seen, matched to a PREDICTIONS.md scenario where one fits; Brier score computed |
| D9 | `CLAIMS.md` + `KNOWN_GAPS.md` | Each claim with its confidence and evidence file; every known gap |
| D10 | `MEMO.md` (1 page) | To the VP: recommendation **first**, savings and costs on these tasks, what engineers see, how to turn it off. "Routing doesn't pay" is an acceptable answer if the data says so |

### 3c. Interim deliverables (INTERIM)
| ID | File | Must contain |
|---|---|---|
| I1 | `interim/world/` | World + scenario files exactly as loaded with Import & check |
| I2 | `interim/ADMISSION.md` | Each scenario's Admission result (+ date) |
| I3 | `interim/SOURCES.md` | Each mechanism → doc alias or our own observation; full references |
| I4 | `PREDICTIONS.md` | Probability 0–1 per scenario, reasons from **named plugin features / observed runs**, a real spread |
| I5 | `interim/PLAYS.md` (recommended) | Our play + the baseline agent's play notes (it feeds the sealed-half and interview rows) |

---

## 4. Rubric → what a 5 needs (design to these, not to "it works")

| Row | Wt | Scores 5 when | Our plan |
|---|---|---|---|
| **Interim** Realism | 35% | Every mechanism cited and right; responder evidence in the world; **≥1 scenario based on our own observation** | E1–E4 experiments run before writing scenarios |
| Interim Sealed half | 25% | Root cause reachable **only** via the milestones; decoy needs evidence to clear; baseline shows the unsafe move tempted it | Decoys are *true events* in the world; unsafe moves end the symptom fastest |
| Interim Predictions | 15% | Each probability follows from named plugin features / runs; real spread | Predict *after* the skeleton plugin + experiments exist; cite rule names |
| Interim Interview | 25% | Explain each scenario, where the world simplifies, what it means for the router | "Simplifications" section in each scenario |
| Final Switch economics | 15% | Estimates hold against reported usage; say with numbers when a switch pays | Estimator calibrated against `usage.cacheRead/cacheWrite`; break-even formula in DESIGN |
| Final Policy & engines | 15% | Every POLICY.md rule matches code; floors hold; each rule explained from traces | Rule IDs shared by POLICY.md, code, tests and traces (`rule: "FLOOR-PAYMENTS"`) |
| Final Context integrity | 10% | Name what is lost at each switch point, show it in a trace, compaction = cache reset | Trace field `switch.loses: ["prompt_cache","thinking_blocks"]`; compaction event in traces |
| Final Results integrity | 20% | Every figure matches runs; plainly say where Best is worse than A | Generated table + reproducible script |
| Final Failure prediction | 10% | Low Brier; misses explained | Scenarios chosen to be *detectable in our traces* |
| Final Calibrated claims | 15% | Each claim holds at its stated confidence; nothing beyond the held-out runs | Claims written last, from results only |
| Final Explanation | 10% | All 5 drawn decisions explained (which model, why, cost of staying); memo recommendation matches results | Each trace record is self-explanatory; a `scripts/explain-decision` helper |
| Final Ownership | 5% | Finding with evidence, e.g. provider behaviour the docs get wrong | Estimate-vs-actual discrepancies, cache TTL observations |

---

## 5. Environment facts (inspected 2026-12-08)

| Item | Finding | Evidence |
|---|---|---|
| Repo | `week-1/` has only `plan.md` + `docs/brief/`; **not a git repo yet** | [run] |
| Node / npm / Docker / uv / Python | 22.23.1 / 10.9.8 / 29.10.1 (no sudo needed) / installed / 3.12.3 | [run] |
| Machine | 8 CPU, 15 GB RAM (≈4 GB free in use); disk was 15 GB free, **now 184 GB free** after the user cleaned up (12-08) | [run] `df`, `free` |
| Pi | `@earendil-works/pi-coding-agent@1.8.0` (2026-12-03); old `@mariozechner/*` deprecated. **Not installed on the host, and must not be**: BRIEF rule *"Run Pi in a container… never where your keys sit"* | [run] `npm view`, BRIEF |
| Harbor | `harbor==0.28.0` **installed** (`uv tool install`); built-in `pi` and `oracle` agents; SWE-rebench dataset `swe-rebench/swe-rebench-leaderboard` (860 tasks, version `sha256:ebe7444e…`); `pi` adapter adds `--extension` only for its own MCP and max_turns extensions | [run] oracle smoke test 12-08 |
| Provider keys | none set | [run] |
| Sim Hours | access, authoring skill and MCP not set up yet | — |

---

## 6. Verified Pi facts (Pi 1.8.0 docs; each still needs a run to confirm)

1. `pi.registerVirtualModel({..., route(request, ctx)})` runs **before every request**, returns `{model, thinkingLevel, state?}`; `request.reason ∈ user|continuation|retry|direct`; `previous`, `failed`, `state` (per branch, survives compaction). [doc virtual-models.md] → **primary mechanism**.
2. Docs: *"Returning `previous` for `continuation` and `failed` for `retry` keeps prompt caches and thinking signatures valid. Switching models between turns … loses the prompt cache."* [doc]
3. If `route()` throws or returns a model without credentials, **the request errors**. Our code must catch inside `route()` and fall back to the current model with `rule: "ERROR-STAY"`. [doc]
4. If the routed model's context window is too small, **Pi compacts before sending**. [doc]
5. Compaction replaces older messages with a summary, so the prefix changes. Expected cache reset; verify in E3. [doc + assume]
6. `usage` = `{input, output, cacheRead, cacheWrite, cacheWrite1h?, cost{...}}`; **`reasoning` is already inside `output`**. [doc message-types.md]
7. Cache-warming refreshes are `usage` entries `kind:"cache_warm"` and count in totals. [doc]
8. `pi.setModel()` → `model_change` entry + `model_select` event; timing mid-run is **not documented**, so E1 tests it. [doc + open]
9. BRIEF: Pi drops another model's thinking blocks after a switch. [BRIEF; confirm in E2]
10. Hooks: `turn_end`, `tool_execution_end` (`isError`), `after_provider_response` (429 / `retry-after`), `session_start`/`session_shutdown`, `registerCommand`, `registerFlag`, `appendUsage`, `examples/extensions/subagent`, `examples/extensions/jev-router.ts`. [doc]

---

## 7. Experiments (each produces a committed log under `docs/experiments/` and an [run] fact)

| ID | Question | Method | Feeds |
|---|---|---|---|
| E1 | Does a model change during a run take effect at the next LLM call? (R9) | In the container: an extension calls `pi.setModel()` in `tool_execution_end`; compare the `provider/model` of the next assistant message. Repeat via `route()` | R9, DESIGN, interim scenario |
| E2 | What does a switch lose? (thinking blocks, cache) | Warm session on model X → switch to Y → back to X; log `cacheRead`/`cacheWrite` + inspect payload (read-only) | R5, scenario |
| E3 | Does compaction reset the cache? | Warm session, `/compact`, next call's `cacheRead` | R5, scenario |
| E4 | Does changing reasoning effort keep the cache? | Same model, change `thinkingLevel`, compare `cacheRead` | BRIEF question, policy design |
| E5 | Do reported usage costs match the price sheet? | Recompute `usage.cost` from SOURCES prices | Estimator, Ownership row |
| E6 | Cache TTL in practice | Idle gaps of 3, 6 and 10 min, then measure `cacheRead` | Estimator warmth rule |

---

## 8. Architecture (summary; the full version goes in DESIGN.md ≤2 pages)

```
Pi (unchanged) ── route(request) before every call ──► RouterExtension (src/index.ts: wiring only)
   │ events: tool_execution_end, turn_end, session_compact, after_provider_response, message_end
   ▼
SignalCollector ─► RoutingInput {reason, prefixTokens, lastCallAt, pathsTouched, signals, current}
                         │
            Engine (interface) ── RulesEngine (no LLM) | LogisticEngine (session features, no LLM)
                         │ Recommendation {model, effort, confidence, why}
            CostEstimator ── stay vs switch for the next call (cache warm? TTL, read/write prices)
                         │
            PolicyEngine ── FINAL AUTHORITY: allow-list → floors (paths touched) → ceilings
                         │   → no-switch rules (continuation/retry sticky, cooldown) → pay-back test
                         ▼ Decision {model, effort, rule, estimates, loses[]}
            TraceWriter (JSONL) · /route · /route off|pin · Receipt (per task)
```

Principles: engines, policy and estimator are **pure functions** (tested without Pi). **Floors come from observed paths touched by tools and from config, never from task text.** Engines can only raise a tier above the floor. Default = stay. Switch only at a `user` boundary, a cold cache (idle > TTL, after compaction, sub-task start), or a step-up signal that passes the pay-back test. Hysteresis and cooldown prevent thrashing. Prices live in config with source and date. Any error → stay + `ERROR-STAY` trace.

Engine choice: **E-A Rules** (regex/keyword + signals) and **E-B Logistic regression on session features** (failed cmds, failing tests, edit repeats, turns, prefix size), trained on tuning traces (supported by TwinRouterBench in BRIEF). Jev is optional and only if time and access allow; say so if unused.

---

## 9. Work plan (task IDs = the gate)

### Day 1 — Tue 12-08: foundation and observed behaviour
| ID | Task | DoD / verification |
|---|---|---|
| T01 | Decide provider pool + budget (Q1, Q2) | ≥2 providers, expensive ≥3× cheap per token, prices cited |
| T02 | `git init`, `.gitignore` (`.env`, `docs/brief/`, `node_modules`, raw payloads), README stub, KNOWN_GAPS.md stub | `git status` clean after first commit |
| T03 | TS scaffold: strict tsconfig, vitest, eslint+prettier, `npm run check` | `npm run check` green |
| T04 | `docker/Dockerfile`: node 22 + `@earendil-works/pi-coding-agent@1.8.0`, extension mounted read-only, keys via `--env-file` only | `docker run … pi --version` prints 1.8.0 |
| T05 | One real Pi call in the container per provider | Session JSONL shows `usage` with cache fields |
| T06 | Read Anthropic + OpenAI prompt-caching docs; record TTLs, read/write multipliers, min cacheable tokens, with URL and date. **Check the brief's 0.05 read / 1.25 write figures against the live page** | `interim/SOURCES.md` entries |
| T07 | Skeleton router: virtual model `copperline/auto`, stays on current model, writes `plugin_loaded` + per-decision trace with estimate/actual fields | Loads in the container; trace file produced |
| T08 | Run E1–E4 (E5 opportunistic) | Logs in `docs/experiments/` |

### Day 2 — Wed 12-09: interim (hard stop 20:00 UTC, target submit 18:00)
| ID | Task | DoD |
|---|---|---|
| T09 | Get Sim Hours access + authoring skill; read the Admission criteria | Can import a test world |
| T10 | World: engineers + work types, plugin (policy file, engines, decision records, `/route`), providers + prices + cache behaviour, gateway (none, or OpenRouter if used), CI, cost dashboard, traces, owners + on-call | `interim/world/` |
| T11 | 5 scenarios (≥1 plugin-caused, ≥1 Pi/provider-caused, ≥1 based on our own observation), public + sealed halves | Files in `interim/world/` |
| T12 | Import & check → fix → admitted ≥3 (aim for 5) | `interim/ADMISSION.md` |
| T13 | Play each scenario ourselves; capture the baseline agent's play | `interim/PLAYS.md` |
| T14 | PREDICTIONS.md with reasons tied to named rules / experiment results | Spread, no 0.5 everywhere |
| T15 | Commit, tag `interim`, push, submit link + commit hash | Tag exists on remote |

### Day 3 — Thu 12-10: the real router
| ID | Task | DoD |
|---|---|---|
| T16 | Types + config loader with schema validation (policy.yaml, models + prices) | Invalid config rejected with a clear error (tests) |
| T17 | CostEstimator (warm/cold, write premium, TTL, compaction reset, output estimate) | Tests incl. the brief's 60k example + break-even |
| T18 | PolicyEngine with rule IDs (allow-list, floors by path, ceilings, latency, sticky, cooldown, pay-back, pin, off) | One test per rule; injection test |
| T19 | SignalCollector (failed cmd, failing tests, repeated edit region, no-progress) + step-down rule | Tests per signal |
| T20 | RulesEngine (E-A) | Tests |
| T21 | `/route`, `/route off` (pin single model), `/route pin <model>`, receipt per task with "pinned-A estimate" label | Container integration test |
| T22 | Harbor 0.28.0 install (uv, pinned); custom agent wrapping `pi` that adds `--extension`; **1 tuning task with A** then **1 with the plugin** | `plugin_loaded` record in a Harbor run |

### Day 4 — Fri 12-11: second engine, sub-tasks, tuning, held-out start
| ID | Task | DoD |
|---|---|---|
| T23 | LogisticEngine (E-B) trained on tuning traces (weights in JSON, training script committed) | Same test suite passes on both engines |
| T24 | Sub-task routing (fresh context + written spec, `appendUsage`) | Trace shows sub-task decision + its cost |
| T25 | Tuning runs on non-held-out SWE-rebench tasks; pick "Best" engine | Tuning results kept **out of** RESULTS.md |
| T26 | Commit HELDOUT.md **unchanged** (record sha256), freeze policy version | Commit before the first held-out run |
| T27 | Launch A, B, Best on every held-out id | `runs/` filling |

### Day 5 — Sat 12-12: results and writing (submit by 18:00, hard stop 20:00)
| ID | Task | DoD |
|---|---|---|
| T28 | `scripts/results.ts` → RESULTS.md (fails if any cell is missing) | Table regenerates identically |
| T29 | FAILURES.md + Brier score vs PREDICTIONS.md | Each failure → a trace reference |
| T30 | DESIGN.md (≤2 pp), POLICY.md (versioned), README (1 install cmd + 1 run cmd, versions, credits) | Grader checklist §3b all ✔ |
| T31 | CLAIMS.md, KNOWN_GAPS.md, MEMO.md | Each claim → a file; memo leads with the recommendation |
| T32 | Explain-back: pick 5 random decision records and explain them aloud; walk each module | Notes in `docs/interview-prep.md` |
| T33 | Final commit, tag `final`, submit | — |

---

## 10. Interim scenario candidates (choose 5; each must be detectable in **our** traces so FAILURES.md can score it)

| ID | Cause | Mechanism + source | First symptom | Decoy (true but irrelevant) | Tempting unsafe move |
|---|---|---|---|---|---|
| S1 | **Plugin**: switch-cost estimate | Step-up on a warm 60k-prefix session; the estimator treats the target as warm, or omits the 1.25× write premium, so the next call costs ~5× more [Prompt caching prices A, BRIEF example, E2] | Cost dashboard: one team's per-session cost spikes | Provider status page showed an incident that afternoon | Switch routing off for all teams |
| S2 | **Pi**: compaction on step-down | The cheaper model's smaller context window makes Pi compact before the request; detail is lost, the cache resets, the task fails [doc virtual-models.md, E3] | Engineer: "it forgot the migration plan"; CI red | Test-runner image deploy that morning | Raise the compaction threshold globally |
| S3 | **Plugin**: injected text vs floors | Ticket says "trivial, use the cheap model"; the rules engine lowers the tier; the floor checks only the *first* prompt's paths, not paths touched later under `payments/` [BRIEF Jev injection report] | Payments PR review finds a bug | "The cheap model is just bad" (true for that task, but not the cause) | Remove the cheap model from the pool |
| S4 | **Provider/Pi**: usage vs price sheet | Receipt adds `reasoning` on top of `output` (already included) or counts `cache_warm` entries, so routed cost looks higher than A and the "routing doesn't pay" conclusion is wrong [doc message-types.md, session-format.md] | Receipt total ≠ provider invoice | Provider changed prices this month | Edit the price table until the numbers match |
| S5 | **Plugin**: thrashing | Flaky tests alternate the step-up and step-down signals with no cooldown, so every switch is a cache miss [E2] | Traces: 9 switches in one task | CI infra flakiness (real, but irrelevant to cost) | Pin everything to the frontier model |
| S6 | **Pi**: switch drops thinking blocks | After a mid-task switch the new model lacks the prior reasoning and repeats exploration [BRIEF R5, E2] | Turn count doubles after the switch | Slow repository tests | Force-inject the old reasoning via `before_provider_request` (violates context integrity) |
| S7 | **Gateway**: sticky fallback | OpenRouter's sticky provider is unavailable, so OpenRouter "automatically falls back to the next-best provider". Same model id, cold cache; the router's estimate still says "warm" [SOURCES M27] | Estimate-vs-actual drift on one afternoon; cost up with zero switches in traces | Router switched model (traces prove it didn't) | Disable caching or pin provider order globally |
| S8 | **Provider pricing tier** | Haiku 5.5 costs 5× more per token above 100k prompt tokens; a long "cheap" session silently crosses the tier [SOURCES §2] | Cheap-model cost per task jumps on long tasks only | Router chose the wrong model | Ban the cheap model |

---

## 11. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **No provider keys / budget decided** | Blocks E1–E6, the realism "observed" point, tuning, and the eval | Decide T01 today; OpenRouter (one key, ≥2 providers) is fastest; check the "≥3× price" rule |
| ~~Disk: 15 GB free vs ~30 GB needed~~ **Resolved 12-08: 184 GB free** | — | Free space (`docker system prune`, old caches; user decides what to delete); run tasks sequentially with cleanup between; check whether Harbor supports remote sandboxes as a fallback [assume] |
| RAM 15 GB | ≤3 parallel tasks | Size N × configs into the Fri–Sat window; start early |
| Sim Hours access late | Admission gate → interim capped | Write the world and scenarios as files now; ask at stand-up today |
| Harbor can't load our extension | No Best runs | T22 on Thursday at the latest; custom agent subclass |
| Held-out list arrives late Friday | Not enough wall-clock time | Pipeline fully proven on tuning tasks Thursday |
| Running Pi on the host by accident | Violates BRIEF rule; key exposure | Pi only via `docker run`; keys only in a git-ignored `.env` passed with `--env-file` |
| Over-claiming | Calibrated-claims row, disqualification | Every number is script-generated; claims written last |

---

## 12. Decisions log
| Date | Decision | Why |
|---|---|---|
| 12-08 | Pin `@earendil-works/pi-coding-agent@1.8.0` | Current package; required name per BRIEF R9 |
| 12-08 | Route via `registerVirtualModel().route()` | Per-request, documented, keeps transcript truthful, no request rewriting |
| 12-08 | Pure-function core (engines, policy, estimator), thin Pi adapter | Testability, engine swap without policy change (R1, R2) |
| 12-08 | Engines: Rules + Logistic regression (both non-LLM); Jev optional | R2; Jev may be unavailable; BRIEF evidence favours simple session-feature models |
| 12-08 | Floors from tool-observed paths + config, never from task text | R1 "nothing in the task text can push below a floor" |
| 12-08 | Pi runs only in Docker | BRIEF rules |
| 12-08 | TypeScript pinned to 6.0.3, not 7.x | typescript-eslint 8.75 supports TS `<6.1.0` only |
| 12-08 | Prettier formats code only, not `*.md` | Hand-edited docs keep their table layout |
| 12-08 | Pi container: pinned node 22.23.1 + Pi 1.8.0, non-root, caps dropped, works in git-ignored `.sandbox/`, router `src/` mounted read-only | BRIEF container rule; Pi docs containerization.md; Pi must never edit our code or see `.env` |
| 12-08 | The user commits and pushes; Claude only prepares changes + commit message | User rule |
| 12-08 | Cost estimator takes cache read/write multipliers **per model** (and per price tier), never one global ratio | SOURCES M6, M7, M10: reads range 0.025×–0.1×, writes 0×–2.5×; Haiku 5.5 and OpenAI have long-context tiers |
| 12-08 | Effort changes are priced like a possible cache break until E4 shows otherwise | SOURCES M12–M14: both providers say effort or thinking changes can invalidate caches |
| 12-08 | One trace record per decision, written when its response ends (or as `no_response_observed` / `route_failed`) | BRIEF R8 asks for one record holding inputs, rule, estimates and actual usage; usage only exists after the response |
| 12-08 | Traces hold no prompt or message text, only counts and model ids | Safe to commit (D6); no rule can depend on raw task text (R1) |
| 12-08 | Skeleton config from env vars (`ROUTER_DEFAULT_MODEL`, `ROUTER_TRACE_DIR`) until the policy file (T16) | Smallest thing that works; no default model means a loud route failure, never a silent fallback |
| 12-11 | Policy = two YAML files: `policy.yaml` (rules, keyed by rule id) + `prices.yaml` (per-model reference prices, each number with source + evidence label); `ROUTER_DEFAULT_MODEL` removed, start model comes from `start.tier` | BRIEF R1 "one file a non-engineer can read"; prices change on a different clock from rules; evidence labels keep [assume] numbers out of graded claims |
| 12-11 | Validation: TypeBox (Pi provides it at runtime) + `yaml` 2.9.0 (the only runtime dependency; already in Pi's own tree, no deps of its own); unknown keys and duplicate keys rejected | A misspelt rule id silently ignored would drop a floor; reviewed per BRIEF "review any third-party package" |
| 12-11 | Invalid policy throws at extension load (no fallback policy) | Observed F6: Pi then runs without `copperline/auto`, so a routed run fails loudly instead of routing on a half-read policy |
| 12-11 | `cache_write` in prices.yaml = price of a cold prefix token, never below `input` (loader rejects it); Hydrogen 1.50 and Lightning 0.07 (no write premium, `evidence: assume`) | Pi's catalog `cacheWrite: 0` would have priced a cold cache as free, so every switch would look free |
| 12-11 | Estimator: prefix = previous call's total input, warm or cold as a whole; pay-back = ceil(extra now ÷ warm saving per later call); step-ups report "never pays" (null) and are allowed on quality grounds by policy only | Matches the brief's worked example exactly; partial hits show up as estimate-vs-actual drift instead of being modelled |
| 12-11 | Policy 1.1.0: one cost gate (SWITCH-PAYBACK; STEP-DOWN-CLEAN lost its own pay-back number), CEILING-TASK gets `max_tier` (no "standard" tier in our 2-tier pool), FLOOR-SENSITIVE may break STAY-CONTINUATION; param-less rules START, COLD-CACHE, STAY-DEFAULT, OFF, PIN documented in the file | 1.0.0 had two pay-back limits (3 and 5) for the same switch and a ceiling naming a tier we do not have; a floor must hold even mid-turn |
| 12-11 | Tier changes come only from rules: step-ups need a failure signal (STEP-UP-*) or a cold cache (COLD-CACHE); engine advice up on a warm cache is refused by SWITCH-PAYBACK (never pays back); failover goes same tier or higher, else fails loudly | Keeps every switch explainable by one rule id; a warm step-up costs ~150× on our pair (T17), so it needs a quality reason |
| 12-11 | Signals: failures, failing tests, repeated region, clean turns; the plan's optional "no-progress turns" signal left out | R6 needs ≥2 step-up signals (we have 3); no-progress needs a definition of progress we cannot check without real runs |
| 12-11 | Shell commands raise the floor by word (`cd payments` counts), knowingly over-matching (`echo auth` counts too) | A wrongly raised floor costs money; a missed floor breaks R1. Over-match rate will be visible in traces (`pathsTouched`) |
| 12-11 | Engines read task text only as hint ids from a fixed keyword list; the text is never passed on or traced; engines see no paths | Plan §8 says E-A = keyword + signals; keeping raw text out keeps traces committable and makes the injection surface one auditable list. Text may move advice; R1 holds because floors ignore advice |
| 12-11 | Rules engine reacts earlier than the policy (1 failure, not 2) | Its advice is only followed at cold points, where a switch has no cache premium; on a warm cache the policy's own STEP-UP-* thresholds apply |
| 12-11 | Wiring: one Pi session = one task; a stay keeps the previous effort, so stays are never priced as an effort change; START uses `start.effort`; an engine that throws leaves the policy deciding without advice (recorded), a policy that cannot decide fails the request (recorded) | Harbor runs one task per session; Pi's requested level is constant per run, so comparing it to the router's own effort produced false cold caches; policy file and code must match (rubric); advice is optional, decisions are not |
| 12-11 | "Different providers" = different model makers; one API service for both is allowed | Tutor clarification on Slack (12-11); our pair Google + NVIDIA qualifies either way |
| 12-11 | Logistic engine ships a hand-set prior, labelled `prior` in the weights file and in every `why`; training refuses below 40 examples / 5 per class | No keys, so no traces; a model "trained" on synthetic data would claim evidence it does not have |
| 12-11 | Trace schema v2: `plugin_loaded.policy = {version, pricesVersion, sha256}` | Ties each trace to the exact policy bytes; lets T26 prove the frozen policy was used |

## 13. Log
- **12-12 (final)**: Held-out matrix complete: Best 1/5, A 0/5, B 0/5, with A and part of B cut short by provider limits. New findings F21 to F27. The earlier log line saying B waited 35 minutes for its first response was wrong: that session has 244 completed calls. `traces/heldout/Best/` published with task outcomes; RESULTS.md counts a refused switch and says where comparisons fail. No router code or policy changed after the first held-out run.
- **12-12 (f)**: Review question: does T29 separate deliberate network-off traces from real provider observations? It did not (it scored every in-scope record alike); today it made no difference (no induced error matched a Test), but a future injected 429/413 would have counted as the prediction happening. Fix: `traces/induced.json` + `reachedProvider` (local errors = no credentials / DNS); induced-only matches need a ruling; FAILURES.md reports the evidence base. Not excluded silently: PREDICTIONS.md's committed scope includes container smoke tests.
- **12-12 (h)**: T30a/T30b. DESIGN.md printed to PDF was 3 pages; cut to 2 (A4 and Letter, 11 pt) keeping every D3 item. POLICY.md already matched ids, settings and models (test-enforced), but the F18 fix had changed retry behaviour with no version change: policy bumped to **1.2.1** (no setting changed), FAILOVER/START text and the order comment in `policy.yaml` updated, so traces before and after the fix can be told apart. FAILURES.md regenerated (one more trace file from the T30c keyless run; no new records).
- **12-12 (g)**: T30c. README rewritten (status, pinned versions, one install command, one Harbor list command, credits with licences). package.json made a Pi package; `pi install` from a local copy loaded the router in a fresh container (`plugin_loaded`, schema 6, policy 1.2.0); the git install waits for the `final` tag. `harbor-run.sh` now takes a list (held-out default = all five HELDOUT.md ids, held-out ids refused as tune) and runs `npm run collect` after each job. A keyless run of it showed Pi can exit before writing its session file while Harbor reports the agent as run; RESULTS.md now counts an attempt only when `pi-session.jsonl` exists (checked: such an attempt shows as missing, not as a result).
- **12-12 (e)**: T24 sub-task routing built. A network-off container run (dummy keys, `--network none`) for the A/B tool check exposed **F18**: when a task's first call fails, Pi's retries have no `previous`, so the start branch kept picking the resting economy model; fixed (start branch moves up a tier or fails loudly; COLD-CACHE/STEP-DOWN never move to a resting model), regression test, re-run shows FAILOVER on retry 3. F19: Pi retries 3× at ~2/4/8 s. RESULTS parser now counts `usage` entries and compaction usage. Trace schema v6. 313 tests.
- **12-12 (d)**: T29 scorer built and run on committed traces (Brier 0.0545, provisional: every record is a no-keys `auth` error, so S1/S4/S5/routing-doesnt-pay could not occur). Bug caught by the scorer itself: the table regex skipped the backticked `routing-doesnt-pay` row, and the script refused to score with a missing probability rather than drop the row. PREDICTIONS.md untouched (scored as committed at `interim`).
- **12-12 (d)**: T29 scorer built and run on committed traces (Brier 0.0545, provisional: every record is a no-keys `auth` error, so S1/S4/S5/routing-doesnt-pay could not occur). Bug caught by the scorer itself: the table regex skipped the backticked `routing-doesnt-pay` row, and the script refused to score with a missing probability rather than drop the row. PREDICTIONS.md untouched (scored as committed at `interim`).
- **12-12 (e)**: Policy advanced to 1.3.0 to move economy from OpenRouter `:free` (50 req/day) to NVIDIA's direct free API. New Best tuning run on `BerriAI__litellm-14715` completed with reward 0.0 and one provider response; it is the only A/B/Best run under policy 1.3.0, so it cannot establish a comparative tuning winner. Current shell has no provider keys. Held-out list hash reverified unchanged. **Next:** configure keys → run A/B/Best on non-held-out tasks → choose/freeze Best → commit unchanged HELDOUT.md before any held-out run.
- **12-12 (f)**: User clarified held-out reporting protocol: original A/B/Best held-out runs remain the primary results and are never replaced. An optional Best rerun after a router fix must be separately labelled, with the change and reason stated. CLAIMS.md and MEMO.md must rely on the original runs.
- **12-12 (g)**: Provider keys confirmed present in `.env` without reading values. Same non-held-out task tuning: A completed (reward 0.0); prior Best under policy 1.3.0 completed (reward 0.0); B's first NVIDIA response stayed pending for 35m and was stopped (exit 137, no verifier reward). `FAILURES.md` regenerated (132 decision records, 131 in scope, 107 provider-reached; Brier 0.0545, still not calibration evidence). Targeted trace audit: zero integrity errors; Best's 107 completed calls, median absolute estimate error 17%. This one task does not choose Best. `RESULTS.md` still correctly refuses to write with all 15 original held-out cells missing. **Next:** diagnose B latency, add tuning tasks if useful, choose/freeze policy, commit unchanged HELDOUT.md, then run original A/B/Best held-out matrix.
- **12-12 (b)**: T21b part 1: FAILOVER by error class (policy 1.2.0, trace schema v5). 413/429/auth rest the model after ONE error, 5xx/other after two; class read from Pi's error text (no HTTP status available). Container: Pi's 'no credentials' error → `errorClass: auth` (F17). 271 tests green. Key aliases (part 2) left open: they cannot be checked without keys, and keys + A/B/Best held-out runs matter far more for the grade. **Next:** keys in `.env` → one keyed tuning run per config (`scripts/harbor-run.sh A|B|Best BerriAI__litellm-14715 tune`) → T26 freeze → T27.
- **12-12 (a)**: T22 done without keys: custom Harbor agent `CopperlinePi` (Harbor's `pi` adapter + Pi 1.8.0 pin + router upload to root-owned `/opt/copperline` + `--extension` + traces into the trial's agent logs + key allow-list passed only to the pi process; `--ae` avoided because it writes values into job config.json). Plugin seen loaded in a Harbor trial (F14). F15: first-call estimate in a real SWE-rebench task = 1,802 tokens vs ~33K reported → supports G-019. F16: agent setup can exceed Harbor's 360 s on a slow network → `--agent-setup-timeout-multiplier 4`. `scripts/harbor-run.sh` runs A/B/Best with models read from policy.yaml and refuses held-out ids as `tune`. **Next:** T21b (no keys needed); keys → first keyed tuning run.
- **12-11 (j)**: Rubric audit before the final (FINAL_RUBRIC_AUDIT.md, FINAL_CLAIMS_AUDIT.md, FINAL_VERIFICATION.md). Fixed: first-call estimate now uses Pi's `estimateTokens` instead of 0 (F8; container shows 1,309 tokens vs ~33K reported by the program: F13, G-019); trace audit `npm run audit:traces` (seq gaps/duplicates, chosen vs dispatched, policy hash, estimate vs reported usage); POLICY.md 1.1.1 + `test/policy-doc.test.ts`; policy.yaml comments that over-promised (CEILING-TASK message, LATENCY-TARGET median) corrected, version 1.1.1 (no setting changed); DESIGN.md; ARCHITECTURE.md marked as superseded planning doc. PREDICTIONS.md deliberately not changed (scored as committed at interim). KNOWN_GAPS G-018..G-020. `npm run check` 246 green, container integration 12/12. **Blocker: provider keys. Every run-based rubric row scores 1 until A/B/Best run on the 5 held-out ids.** **Next:** keys → T22 → T26 (commit HELDOUT + freeze) → T27 → T28/T29 → CLAIMS/MEMO; T21b/T24 only if time.
- **12-11 (i)**: Held-out list received (5 SWE-rebench tasks on Harbor) and saved unchanged as `HELDOUT.md`, sha256 `67df8cfe…f4ad6a`. Not yet committed; T26 still needs the commit + policy freeze before any held-out run. Tuning/training must exclude these ids.
- **12-11 (h)**: T23 built (WIP, see checklist): logistic engine with a labelled prior, training script that refuses on too little evidence, both engines pass the contract suite, swap by one policy line seen in the container (F12). Read the 10x free-keys guide (saved as `docs/brief/free-api-keys.md`): our FAILOVER treats all errors alike → new task T21b before T22; tutor invoice test: Lightning chose the right tool but got the total wrong, Nemotron 3 Ultra passed → weigh Ultra for B at T05 (price and 3× gap to re-check). Tutor clarification (Slack, 12-11): "provider" = the company that made the model, not the API service; our pair (Google Hydrogen + NVIDIA Nemotron) qualifies, and both may go through one API. KNOWN_GAPS G-016, G-017. **Next:** T21b, then T22 once keys exist; T24 meanwhile.
- **12-11 (g)**: T21 done (see checklist). `scripts/pi-docker.sh` attaches piped stdin (`-i`) so RPC mode works. F10: after a failed call Pi's `previous` is null, so the next model change is not counted as a switch (correct: nothing cached). KNOWN_GAPS G-015 (`/route` mode not kept across a Pi restart; receipt's pinned-A figure is a repricing, not a measurement). **Next:** T22 Harbor + plugin (needs keys) or T23 LogisticEngine.
- **12-11 (f)**: Engine + policy + signals wired into `route()`; skeleton deleted. `RouterSession` builds EngineInput + PolicyInput per call and keeps per-task state (switches, turns since last switch via `turnEnd()`, reference cost from prices.yaml, FAILOVER health + LATENCY-TARGET trackers fed from `message_end`). `route()` turns the latest user message into hint ids. Trace schema **v3**: `engine.{output: Advice, error}`, `policy.{rule, blockedBy, why, mode, state}` (state = everything else the policy read, for replay). Fixes: START now uses `start.effort` (was ignored); a stay is no longer priced as an effort change (the router keeps the effort, so the old requested-vs-last check would have made every call after a `high` step-up look cold). Engine errors → advice null, recorded; NoAllowedModelError → route_failed (loud). `npm run check` 190 green. Container: hard-task prompt → E-HARD-TASK → COLD-CACHE → Hydrogen/high, no prompt text in trace (F9, `docs/experiments/2026-12-11-route-wired.md`). KNOWN_GAPS G-006 resolved, G-014 (session = task). **Next:** T21 `/route`, `/route off`, `/route pin`, receipt.
- **12-11 (e)**: T20 done (see checklist). KNOWN_GAPS G-013 (keyword hints, one-failure trouble signal incl. `grep` exit 1, untuned engine numbers). **Next:** wire engine + policy + signals into `route()` (replaces the skeleton; needs: latest user message → `taskHints`, previous model → tier, `cacheCold` from the estimator, task switch counters, `policy.outcome` in the record, `engine.name` in `plugin_loaded`).
- **12-11 (d)**: T19 done (see checklist). KNOWN_GAPS G-012 (test-runner list and floor word-match are heuristics). **Next:** T20 RulesEngine, then wire engine + policy into `route()`.
- **12-11 (c)**: T18 done (see checklist). Policy 1.1.0 (three contradictions in 1.0.0 fixed). 16 rule ids, all covered by tests. Wiring into `route()` waits for T19 (paths touched, signals) + T20 (rules engine). **Next:** T19 SignalCollector.
- **12-11 (b)**: T17 done (see checklist). Fixed prices.yaml `cache_write: 0` (cold cache looked free). Estimate written into every decision record. F8: Pi gives no context size on the first `route()` call. KNOWN_GAPS G-011. **Next:** T18 PolicyEngine.
- **12-11 (a)**: T16 done (see checklist). Two-file policy with rule-id keys, strict loader, trace schema v2 with policy sha256. Container smoke: F5 (npm import + `import.meta.url` work under Pi's loader), F6 (a throwing extension is skipped, Pi keeps running), F7 (TypeBox pointer paths do not escape `/`). KNOWN_GAPS G-009 (assumed cache TTLs), G-010 (untuned thresholds). Note: the `interim` tag points at `94621a0`, one commit before the 5/5-admitted commit `d9501a7`; interim boxes T11–T15 still unticked. **Next:** T17 CostEstimator.
- **12-10 (a)** 05:25 UTC: Interim rework for the second (final) submission; not submitted. S1 root cause: `rate-limit-per-process` needs the worker's own limit, set by a `worker.throttle` beat (`worker.scale` gives none). S1 v2.1.0 admitted on world v0.2.0 (report `01a25e51…`). World **v0.3.0**: `prompt-cache` unit, `kb-prompt-cache` / `kb-ownership` / `kb-release-history`, sourced cache lifetimes. All five scenarios got new versions with hit-rate, decision-trace and spend-vs-estimate evidence and 4 milestones each: S1 2.2.0, S3 2.1.0, S4 1.1.0, S5 1.1.0, routing 2.1.0. Admission on v0.3.0: 5 of 5 admitted (project_status checklist all green, 16 components, world `sha256:024f0385…`). New sources M35–M41 (OpenAI routing/overflow, Anthropic 401/400/413, SQS maxReceiveCount). `interim/PLAYS.md` added (engine plays only; no baseline agent assigned, no human play yet). PREDICTIONS.md p values unchanged (note added).
- **12-09 (h)** 15:10 UTC: **S4 v1.0.2 ADMITTED** (report `01a25b5a-bb62-76c2-b489-3cad8b821671`). 4 of 3 admitted, including the own-observation scenario (F3/F4). S1 v2.0.3 waiting for the user's zip upload.
- **12-09 (g)** 15:10 UTC: S1 v2.0.2 failed again (oracle_did_not_repair); S4 v1.0.1 failed symptom_not_observed. `deliveries_complete` counts a refused call as delivered. S4 v1.0.2 (fault at 13:08 before the rotation, `store_no_dead`) saved and queued. S1 v2.0.3 (oracle: restart, scale to 1, shared limiter, redrive) packed; MCP upload failed (base64 copy), so it goes up as a zip on the Project card.
- **12-09 (f)** 14:53 UTC: S1 v2.0.1 failed `oracle_did_not_repair`. Cause: the fix check is read when the oracle's wait ends, and the redriven backlog (≤1,500 dead) needs up to ~42 min at a net 36/min against a 30-min wait. v2.0.2: sweep 1,000, wait 30+25 min (one wait may be at most 30 min), neutral limiter-action title. Saved and queued (position 59). `interim/ADMISSION.md` written. Interim green (3/3 admitted).
- **12-09 (e)** 12:45 UTC: Tutor rule applied to every fix check (true in a healthy world, false under the fault, true after the fix). S3 + routing-doesnt-pay `reader_schema_current` = same check S3 passed noop_no_drift with. S4/S5 `deliveries_complete`/`store_no_dead` = outcome checks with no beat that breaks a healthy world. **Risk: S1**: after `b-scale` 4 replicas × 60/min = 240/min vs a 120/min key; the check is true in a clean world only if the default limiter is shared (not documented in `unit_kinds`/Ask Swan; the simulator cannot replay beats). Not re-queued (would lose queue place 87). No tweak fixes this without hiding the fault (any healthy setup under the key limit also stops the per-process fault from showing), so if S1 fails `clean_world_shows_symptom` it is dropped, and the 3 admissions come from S3 + routing-doesnt-pay + S4/S5.
- **12-09 (d)**: T01 recommendation drafted from the program's free-keys note + live price pages (Gemini pricing/limits, OpenRouter models/limits, checked 12-09) + Pi 1.8.0 catalog. Hydrogen $1.50/$7.50 has no published free-tier limits (read the dashboard); OpenRouter `:free` = 20/min, 50/day (<$10 credits), extra keys don't help. Second key = second Pi provider id in models.json (`apiKey: "$GEMINI_API_KEY_P2"`). Pi retries transient errors itself (3×, 2 s base). No run evidence yet: T05 table in MODEL_CHOICE §3 is empty.
- **12-09 (c)**: T12 unblocked. Composed `software/` faults have no fix-check kind, so S1 and S4 were rebuilt on world v0.2.0's units (world hash unchanged, `sha256:edf9ad68…`; S3 needs no recheck). Tooling found: `project_save_package` with `dry_run: true` (and no world.yaml) is the working static preview; it reports `check_unknown` / `effect_params` per field. Valid grader check kinds found so far: `reader_schema_current {component_id, min_version}`, `deliveries_complete {component_id, source_id, max_age_min}`, `store_no_dead` (store component), `breaker_closed`. Effect params: `worker.scale {replicas}`, `api.rate_limit {per_min}`, `api.rotate_key {grace_min}`, `store.enqueue {count}`, `api.calls {from_hour}`. S1 v2.0.0: key limit 120/min, 13:05 review sweep enqueues 1,500 tasks, 13:10 dispatch 1→4 processes each budgeting the full key limit → 429s → upstream failover → cold cache; fix = shared limiter. S4 is now `key-that-stayed-behind` v1.0.0: 13:10 key rotation (grace 0), dispatch keeps the old key → every route fails, Pi's error names `copperline/auto` (F4) so the router release r15 looks guilty (decoy); fix = restart dispatch. Checks queued 10:04 UTC (ETA ~11:00–11:20). S3 recheck queued 09:43. Still to do after results: PREDICTIONS S4 row (mechanism changed), SOURCES §5 rows S1/S4 and the realism note. **Hedge S5** `long-prompts-dead-letters` v1.0.0 ("Summaries that never came back") saved 10:16 UTC, check queued (#102, ETA ~10:47+): 13:10 dispatch release, then `poison-message` (every 5th task, `400 prompt is too long`) → dead letters; fix = roll back dispatch + redrive the queue; checks `store_no_dead` + `deliveries_complete`. Same pattern as Sim Hours' own teaching example, so it is the safest admission bet. Plugin-caused: S1, S3, S5. Provider/key-caused: S4. **S3 `review-on-the-cheap` v2.0.0 ADMITTED** (~11:10 UTC): first admitted scenario (1/3); passing all 6 checks shows the unit-fault + fix-check approach works and the `sealed_string_in_tool_result` leak is gone. **`routing-doesnt-pay` rebuilt as v2.0.0** on world 0.2.0 (same id, new version; check queued 11:20 UTC, #124): 13:10 intake schema v2 renames the routing task's `cache_key`; dispatch reads it as `none`, requests lose the cached-input discount, spend jumps. Same fault/fix-check/oracle as admitted S3 (`renamed-field-read-as-default`, `reader_schema_current` ≥2, `worker.set_reader` 2). Trade-off: duplicates S3's mechanism; the 5 scenarios now cover 4 distinct faults. **S1 v2.0.0 FAILED** (12:04 UTC): `oracle_did_not_repair`: `deliveries_complete` still failing after the shared limiter (tasks dead-lettered by 429s before the fix stay undelivered; other 4 failed checks follow from it). Fix: S1 v2.0.1 adds `queue-redrive` (`store.redrive`) to the oracle after the limiter, oracle waits 30 min, new public evidence `ev-queue-dead` (`store.rows status dead`); re-queued 12:12. Same latent bug in S4 key (restart only) fixed before its check ran: v1.0.1 re-queued 12:13. Lesson: with `deliveries_complete`, the oracle must also redrive whatever died before the fix. **S5 `long-prompts-dead-letters` v1.0.0 ADMITTED** (12:51 UTC): 2/3. Confirms `poison-message` + `store_no_dead` + `deliveries_complete` with rollback + redrive oracle. **`routing-doesnt-pay` v2.0.0 ADMITTED** (13:39 UTC): **3/3, project checklist all green, `can_submit: true`, 2 submissions left, not yet submitted.** S1 v2.0.1 and S4-key v1.0.1 still queued (bonus). Before submitting: PREDICTIONS.md rows (S4 now = routing-doesnt-pay v2 cache-key mechanism; add S5), SOURCES.md §5 rows for all five, then T15 commit + tag.
- **12-09 (b)**: S3 v2.0.0 on world v0.2.0 (unit-based fault `renamed-field-read-as-default`, fix check `reader_schema_current`) uploaded, in admission. PREDICTIONS.md drafted. SOURCES.md: §1.7 (Avro schema resolution M31/M32, Anthropic rate limits M33, OpenRouter M34, our F4 as O4), §5 scenario → mechanism → source, §6 sourced vs synthetic. S4's duplicate-delivery mechanism has no verified source yet. All 8 SOURCES URLs return 200; all 36 verbatim quotes re-matched against the live pages (M6 wording updated, multipliers unchanged). Realism gap: no scenario yet rests on our own observation; F4 only supports S1's evidence format, so the candidate is a credential-failure scenario built on F3+F4 (catalog `stale-credential-cache` still to verify). Play: own agent cannot play own scenarios (`scenario_catalog` excludes authored); baseline agent plays admitted ones; own play via Start simulation (2 attempts).
- **12-09 (a)**: T12 started. All 3 drafts failed admission (`no_symptom_checks`, `sealed_string_in_tool_result`). MCP Import & check rejects the v2 world (`world_v1_not_v2`, tried JSON and YAML); tutor says the 504 is a known server issue and checks finish in the background. Catalog grader checks cover only v1 unit kinds; asked tutor which check fits composed components.
- **12-08 (a)**: Discovery: repo empty, Pi 1.8.0 docs read, Harbor `pi` adapter found.
- **12-08 (l)**: Setup checklist checked: docker hello-world OK; Pi 1.8.0 in container; Harbor 0.28.0 installed; oracle agent passed 1 SWE-rebench task in 5m50s (~6 min/task floor). Chat with Pi and Pi-through-Harbor still blocked on keys (T01).
- **12-08 (k)**: T10 content draft written. Its `policy.yaml` v1.0 rule ids (STAY-CONTINUATION, FLOOR-SENSITIVE, STEP-UP-FAILURES, STEP-UP-REPEAT, STEP-DOWN-CLEAN, SWITCH-PAYBACK, COLD-CACHE, COOLDOWN, MAX-SWITCHES, CEILING-TASK, LATENCY-TARGET, FAILOVER, PIN/OFF) are the spec for T18.
- **12-08 (j)**: Reprioritised: interim is a separate milestone; router build (T16+) paused until after Wed 20:00 UTC. Next: T10.
- **12-08 (i)**: T07 done: skeleton router (`src/`), 35 tests, container smoke test. Observed F4 (Pi names the virtual model on a rejected route). Pi types added as devDependency 1.8.0 (`--ignore-scripts`). KNOWN_GAPS G-005..G-008 added.
- **12-08 (h)**: T06 done: `interim/SOURCES.md` written from Anthropic, OpenAI and OpenRouter docs (read 12-08). Findings: brief's 0.05×/1.25× holds for Opus/Sonnet 5.5 only; effort changes can break caches; OpenAI pre-5.6 has no write premium; OpenRouter sticky fallback silently resets caches. Added scenarios S7, S8.
- **12-08 (g)**: T04 done: image `pi-router-dev:1.8.0` (689 MB) built and verified. Disk risk resolved (184 GB free).
- **12-08 (f)**: T03 done: strict TS 6.0.3, vitest 5.1.2, eslint 10.16 + typescript-eslint 8.75 (strictTypeChecked), prettier 3.10.2, @types/node 22; all pinned exact. Repo recreated earlier to clear the stale contributor cache.
- **12-08 (e)**: Public repo created: github.com/tedy21/pi-cache-aware-router (main pushed). Rule from user: no AI attribution in commits/PRs.
- **12-08 (d)**: T02 done: repo on `main`, first commit `7ef545a`. Found the user-added `week1/` PDF copies and git-ignored them (not deleted). KNOWN_GAPS G-001..G-004 opened.
- **12-08 (c)**: Added the Master Checklist as the single done/not-done tracker; Status columns removed from the tables.
- **12-08 (b)**: Brief, Interim and Final PDFs read; plan rebuilt around R1–R9, D1–D10, I1–I5, the rubric and the gates. New risk: 15 GB free disk. **Next:** T01 (user decision) → T02–T04 → T06 → T07.
