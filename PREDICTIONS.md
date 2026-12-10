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

| Scenario (Sim Hours admission, 2026-12-09) | Event measured in our own runs | p |
|---|---|---|
| S1 `cache-stopped-hitting` (**not admitted**, see `interim/ADMISSION.md`) | A rate-limit error on one session while another session was active in the same minute | **0.40** |
| S3 `review-on-the-cheap` v2.0.0 (admitted) | A request routed below its configured floor because our policy loader filled a default for a renamed key | **0.10** |
| S4 `key-that-stayed-behind` v1.0.2 (admitted) | A provider refuses a key that worked earlier in the same session | **0.10** |
| S5 `long-prompts-dead-letters` v1.0.0 (admitted) | A provider refuses a request because it is too large | **0.30** |
| `routing-doesnt-pay` v2.0.0 (admitted) | A cache setting read as its default after a rename, so warm calls lose the cached-input discount | **0.05** |

S1 is kept with its probability: it did not pass admission, so it is not graded as a scenario, but the failure it describes is still a real risk for our runs. S4's row was rewritten for its final mechanism (a credential kept after rotation) before this commit; the earlier S4 idea (usage counted twice) was never built.

> **Status note, 2026-12-10 (no probability changed).** All five scenarios were re-saved on world v0.3.0. S1 is now **admitted** (v2.2.0); its mechanism is unchanged, and the fix was to plant the per-process limit with `worker.throttle` (see `interim/ADMISSION.md`). The other four got new versions (S3 2.1.0, S4 1.1.0, S5 1.1.0, `routing-doesnt-pay` 2.1.0) that add evidence and milestones. Their mechanisms, and therefore the events predicted here, are the same. The *Tests* and *p* values above and below are left exactly as committed on 2026-12-09, because this file is scored as committed at the interim deadline.
---

## S1: rate-limit errors under parallel sessions (p = 0.40) · scenario not admitted

**Scenario vs our runs.**
- *Scenario (not admitted):* in Copperline, each dispatch process limits only its own requests, so together they pass the provider's shared limit. Five versions failed admission; the last two because the fault changed no evidence compared with a healthy world (`interim/ADMISSION.md`).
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
- The provider pool is not final (T01). The recommendation (`docs/MODEL_CHOICE.md`) is free tiers: OpenRouter `:free` at 20 requests per minute and 50 a day, which makes this more likely, not less. On a paid Anthropic Start tier, Haiku 5.5 allows 4,000 requests per minute (SOURCES M33).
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

## S4: a key refused after it worked (p = 0.10)

**Scenario vs our runs.**
- *Scenario (admitted, v1.0.2):* Copperline rotates the team provider key at 13:10. The dispatch loop read the key at start-up and keeps the old one, so the provider refuses every call; Pi's error names `copperline/auto`, which makes the router look guilty (the decoy). Restarting dispatch fixes it.
- *Our runs:* Pi reads provider keys from environment variables when the container starts (`scripts/pi-docker.sh`, `--env-file`). A key that is revoked, rotated or disabled while a session runs stays in that process until it restarts.

**Test.** A decision record with `outcome` `"error"` whose `error` text contains `401`, `403`, `unauthorized`, `invalid api key` or `permission denied` (case-insensitive), for a provider that has a `"completed"` record earlier in the same `sessionId`. A key that never worked does not count.

**Why it could happen:**
- We observed both halves of this pattern ourselves. F3: a missing credential ends the request with an error and our router records it with no silent fallback. F4: Pi's error names the virtual model `copperline/auto`, not the provider, so the first reading blames the router (`docs/experiments/2026-12-08-t07-skeleton-smoke.md`).
- Free-tier keys can be disabled or regenerated by us mid-week (for example a second Gemini project key, `docs/MODEL_CHOICE.md` §2), and a long Harbor run would keep the old one.

**Why it probably won't:**
- We do not plan to rotate keys during runs, and each Harbor task starts a fresh container, which reads the current `.env`.
- A refused request on a free tier is far more likely to be a 429 (S1) than a 401/403.

## S5: a request too large for the provider (p = 0.30)

**Scenario vs our runs.**
- *Scenario (admitted):* after release r15 the router sends large summarize tasks to the economy model; the provider refuses them every time (`400 prompt is too long`), and after three attempts they sit dead in the queue.
- *Our runs:* the same refusal on a real request: our router picks a model whose limit the request exceeds.

**Test.** A decision record with `outcome` `"error"` whose `error` text contains `413`, `too long`, `too large`, `context length` or `request too big` (case-insensitive).

**Why it could happen:**
- Pi's first request is about 33,000 tokens and SWE-rebench sessions grow from there (the program's free-keys note, 8 Dec 2026, observed a 38,046-token opening request).
- That note lists 413 "request too big for the free limit" as a common error on free tiers, and our recommended pool is free tiers (`docs/MODEL_CHOICE.md`).
- Our plugin does not check request size against a model's limit before routing (`src/` has no such check).

**Why it might not:**
- Both recommended models list 1,000,000-token context windows in Pi 1.8.0's catalog, far above a 33,000-token request.
- A free-tier size limit, if any, may show up as a 429 (rate) rather than a 413, which this Test does not count.
---

## `routing-doesnt-pay`: cache setting lost to a renamed key (p = 0.05)

**Scenario vs our runs.**
- *Scenario (admitted):* the intake moves to task schema v2, which renames the session's prompt-cache key; dispatch still decodes v1, so requests go out with no cache key and lose the cached-input discount. Spend jumps and routing gets the blame (the decoy).
- *Our runs:* our plugin sets no cache key; Pi does. The matching failure is a cache-related setting in our configuration (for example a Pi cache-retention setting, or a session id we pass) renamed and silently read as its default.

**Test.** Both: (a) decision records on the same model, less than 5 minutes apart, where the later one reports `cacheRead` = 0 although the earlier one reported `cacheRead` > 0; and (b) a diff at that commit shows a cache-related configuration key renamed and read as its default. Cache misses without (b) do not count: Gemini caching is implicit and not guaranteed (`docs/MODEL_CHOICE.md`).

**Why it probably won't:** the same reasons as S3. Our configuration fails loudly on a missing value (`src/config.ts`, F3), and our plugin has no cache configuration of its own today.

## The spread
- **S1 is the most likely (0.40).** It needs no bug of ours, only parallel runs and a low shared limit (free tiers make the limit lower), and our plugin has no defence against it.
- **S5 (0.30) needs only one large request on a free tier,** and our plugin does not check request size before routing.
- **S4 (0.10) needs a key to stop working mid-session,** which we do not plan but have seen the shape of (F3, F4).
- **S3 (0.10) needs a mistake that today's code already guards against,** in a feature (floors from a policy file) that may not exist this week.
- **`routing-doesnt-pay` (0.05) needs the same kind of mistake in configuration we do not have yet.**

If T01 picks a paid tier with high limits before the held-out runs, S1 and S5 become much less likely. This file still keeps their numbers, because it is scored as committed.
