# PREDICTIONS: will each scenario's failure happen in our own runs this week?

Committed for the interim on **2026-12-09**. The final scores this file **as committed at the interim deadline** against `FAILURES.md`, with a Brier score. These probabilities are not changed after that commit.

**Runs in scope.** Every Pi session we run through `copperline/auto` from 2026-12-09 to 2026-12-12: container smoke tests, tuning runs and held-out runs in Harbor.

**How each prediction is scored.** Each row has a *Test*: a condition on our own decision records (`.router/traces/*.jsonl`) or on files in the repository.
- It **happened** (outcome 1) if FAILURES.md lists at least one case that meets the Test and points to the trace record, or the commit, that shows it.
- Otherwise it **did not happen** (outcome 0). That includes when the code the Test needs was never built.

**Scenario vs our runs.** Each scenario is a *simulated* fault in the Sim Hours world (Copperline, fictional). Each prediction is about the *corresponding* failure in our real plugin. The two are not the same event, and each section below says how they differ.

**The plugin these reasons are about (at this commit):**
- engine `skeleton-stay` (`src/skeleton.ts`);
- configuration from environment variables only (`src/config.ts`), with the policy file still to come (plan T16);
- one decision record per `route()` call (`src/session.ts`);
- no rate limiter and no handling of 429 errors anywhere in `src/`;
- no provider keys yet (plan T01);
- one observed run, the T07 smoke test (`docs/experiments/2026-12-08-t07-skeleton-smoke.md`, findings F1–F4).

| Scenario | Event measured in our own runs | p |
|---|---|---|
| S1 (planned, not built): parallel sessions exceed a shared provider rate limit | A rate-limit error on one session while another session was active in the same minute | **0.40** |
| S3 `review-on-the-cheap` v2.0.0 (in admission) | A request routed below its configured floor because our policy loader filled a default for a renamed key | **0.10** |
| S4 (planned; mechanism unresolved) | One response's usage counted twice in our cost totals | **0.05** |

S1 and S4 are not built yet, and S4's scenario mechanism is unresolved (see SOURCES §5). If either scenario's mechanism changes before the interim commit, its row is rewritten for the new mechanism **before** that commit, never after.

---

## S1: rate-limit errors under parallel sessions (p = 0.40)

**Scenario vs our runs.**
- *Scenario (planned):* in Copperline, each dispatch process limits only its own requests, so together they pass the provider's shared limit.
- *Our runs:* the same pressure on our Pi sessions, which share one provider account.

**Test.** A decision record meets the Test when both hold:
- its `outcome` is `"error"`, and its `error` text contains `429` or `rate limit` (case-insensitive);
- another `sessionId` has a decision record with `ts` within the 60 seconds before it.

A 429 that Pi retries successfully on its own leaves no error record, so it does not count.

**Why it could happen:**
- **Our plugin has no limiter.** `src/` contains no rate limiting and no 429 handling.
- **We will run sessions in parallel.** Harbor runs are planned at up to 3 tasks at a time (plan §11, the RAM limit). Each task is its own Pi process with its own router instance.
- **The provider's limit is shared, not per process:**
  - Anthropic: *"Limits are set at the organization level."*
  - OpenRouter: *"Making additional accounts or API keys will not affect your rate limits"*.
  - OpenRouter free models allow 20 requests per minute (SOURCES M30, M33, M34).

**Why it might not:**
- The provider pool is not decided yet (T01). On a paid Anthropic Start tier, Haiku 5.5 allows 4,000 requests per minute (SOURCES M33). Three agents would not come near that.
- Whether Pi retries a 429 on its own has not been checked.

**How the number is built** (our judgement, not measured):
- P(a low-limit pool) ≈ 0.5.
- P(an error under the Test | low limit, 3 parallel) ≈ 0.75.
- P(an error under the Test | paid tier) ≈ 0.05.
- 0.5 × 0.75 + 0.5 × 0.05 = **0.40**.

**What F4 adds, and what it does not.** In our smoke test, when Pi rejected a route (no credentials), the error record had `chosen` = `anthropic/claude-opus-5-5` but `dispatched` = `copperline/auto`.
- So FAILURES.md attributes errors by `chosen`, not `dispatched`.
- F4 is **not** evidence that a rate-limit failure will happen. It was a missing-credentials error, not a 429. It says nothing about rate limits.

## S3: renamed key read as its default (p = 0.10)

**Scenario vs our runs.**
- *Scenario (simulated):* Copperline's task intake renames the task field `floor` to `min_tier`. The dispatch worker still reads the old schema, so `floor` takes its default `standard`.
- *Our runs:* our plugin has no task schema and no dispatch worker. It never reads a floor from task text (plan §8: floors come from the paths touched and from config). The only matching failure in our plugin is a renamed key in **our policy file** being read as missing and replaced by a default. That is the event measured here.

**Test.** Two conditions together:
- (a) a decision record shows a chosen tier below the floor that the policy file in force set for that request's paths;
- (b) at that commit, the policy loader read a policy key under a name the policy file no longer used, and fell back to a default for it. This is shown by the diff of the policy file or the loader.

Today's decision records hold no tier or floor fields (the engine is `skeleton-stay`; `policy.outcome` is `"not_implemented"`). If floors are not implemented this week, the Test cannot be met, and the outcome is 0.

**Why it could happen:**
- The policy file does not exist yet. T16 replaces the environment configuration with it after the interim, under time pressure, and keys may be renamed during tuning.
- The modelled behaviour is documented: a reader with a default for a field the writer no longer sends *"should use the default value from its field"* (Apache Avro spec, SOURCES M31). That is a rule for Avro readers. We use it as the model for this kind of failure, and do not claim our loader uses Avro.

**Why it probably won't:**
- **Our loader does not fill a silent default for the model today.** A missing `ROUTER_DEFAULT_MODEL` becomes `null` (`src/config.ts`, `loadConfig`), and routing then fails loudly (`src/skeleton.ts`: *"copperline/auto has no earlier response to stay on and no default model"*).
- We observed this fail-loudly path in a real run: F3 recorded `outcome: "error"` with Pi's message and no silent fallback.
- T16 is a *"config loader with schema validation"*, and its definition of done is *"Invalid config rejected with a clear error (tests)"*. A renamed key fails validation only if the schema also rejects unknown keys or requires the renamed one. That is planned but not yet built, which is why the number is 0.10 and not lower.
- Floors may not be implemented this week at all (see the Test).

## S4: usage counted twice (p = 0.05)

**Scenario vs our runs.**
- *Scenario:* not built, and its Sim Hours mechanism is **unresolved**. The candidate (`webhook-duplicate-delivery`) has no verified source and no confirmed repair path (SOURCES §5).
- *Our runs:* there are no webhooks in our pipeline. The matching failure is the same model response counted twice in our own cost totals.

**Test.** Either of these:
- two decision records with the same `sessionId` and `seq`;
- a cost total in RESULTS larger than the sum of `actual` over distinct (`sessionId`, `seq`) decision records for the same runs.

**Why it probably won't:**
- **Usage is attached once per decision.** `Session.complete()` (`src/session.ts`) takes the pending decision, sets `pending = null`, then writes one record. A second completion finds no pending decision and returns without writing anything (the early `return` at `src/session.ts:99`).
- `seq` increases on every `route()` call, so a retry gets its own record, not a copy.
- Reasoning tokens are stored as `reasoningSubsetOfOutput`, not added on top of `output`, because Pi already includes them in `output` (SOURCES M21).

**Why it might:**
- The results script (T28) is not written yet.
- The same response's usage is in two places: our decision record (`actual`) and Pi's own session file (SOURCES M21). A results script that adds the two sources together, rather than picking one, would count each response twice.
- Pi's cache-warming entries (SOURCES M22) are real spend, not duplicates, so including them does **not** meet the Test.

---

## The spread
- **S1 is the most likely (0.40).** It needs no bug of ours, only parallel runs and a low shared limit, and our plugin has no defence against it.
- **S3 (0.10) needs a mistake that today's code already guards against,** in a feature (floors from a policy file) that may not exist this week.
- **S4 (0.05) needs a bug in code written to prevent it,** or a results script that mixes two usage sources.

If T01 picks a paid tier with high limits before the held-out runs, S1 becomes much less likely. This file still keeps 0.40, because it is scored as committed.
