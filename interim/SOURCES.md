# SOURCES: where each mechanism comes from

Every mechanism used in the world, the scenarios and the router is listed here with its source **alias** (full references at the end). Pages in §1.1–1.6 were read on **2026-12-08**; §1.7 on **2026-12-09**. Prices change often; the numbers below are a snapshot from that date. **§5 maps each scenario to its mechanism and source; §6 separates sourced facts from simulated data.**

**Evidence levels**
- **[verbatim]**: quoted from the page as fetched.
- **[page-summary]**: from a part of the page that the fetch tool returned only in summary. Plausible but not quoted; it must be confirmed before a graded claim rests on it.
- **[brief]**: stated in the TRP2 Week 1 brief.
- **[observed]**: seen in our own runs (log in `docs/experiments/`). So far: F1–F4 from the T07 container smoke test (`docs/experiments/2026-12-08-t07-skeleton-smoke.md`, no provider keys). Observations that need real model responses wait on provider access (plan.md T01, T08).

---

## 1. Mechanisms

### 1.1 Prompt caches and their lifetimes
| # | Mechanism | Source | Level |
|---|---|---|---|
| M1 | Anthropic default cache lifetime is 5 minutes, refreshed for free on every hit: *"By default, the cache has a 5-minute lifetime. The cache is refreshed for no additional cost each time the cached content is used."* | Prompt caching prices A | verbatim |
| M2 | Anthropic optional 1-hour lifetime, at a higher write price (M5) | Prompt caching prices A | verbatim |
| M3 | Anthropic lifetime is measured from the **start** of the request: *"measured from the start of the request that writes or reads the cache entry, not from the end of its response."* So a long-running call eats into the 5 minutes. | Prompt caching prices A | verbatim |
| M4 | OpenAI (models before GPT-5.6): *"`in_memory`: Entries typically remain active for around 5 to 10 minutes of inactivity, up to one hour."* `24h` retention *"typically keeps entries available for around 30 minutes and can retain them for up to 24 hours"*; non-ZDR organisations default to `24h`. GPT-5.6 and later: `prompt_cache_options.ttl` = `30m` (default) or `12h`. | Prompt caching prices B | verbatim |
| M4a | Lifetimes are **"typically"**, not guaranteed, on OpenAI. A cache can be gone earlier than the nominal lifetime, so the estimator must treat warmth as a probability. | Prompt caching prices B | verbatim ("typically") |

### 1.2 Cache prices (multipliers of the base input price)
| # | Mechanism | Source | Level |
|---|---|---|---|
| M5 | Anthropic cache **write**: 1.25× base input (5-minute), 2× (1-hour) | Prompt caching prices A | verbatim |
| M6 | Anthropic cache **read**: *"Cache hits and refreshes on Claude Opus 5.5 and Claude Sonnet 5.5 are priced at 0.05x the base input price."* Fable 5.1/5.2 and Mythos 5.1/5.2: 0.025×. *"All other models use the standard 0.1x multiplier."* (Quote re-checked 2026-12-09; the 12-08 wording "0.1x base input price on most models" is no longer on the page. The multipliers are unchanged.) | Prompt caching prices A | verbatim |
| M7 | OpenAI GPT-5.6 and later: write 1.25× (`30m`) or 2.5× (`12h`); read *"0.1× the ordinary input rate on most of these models and 0.05× on GPT-6.2 Astra, GPT-6.2 Sol, GPT-6.1 Sol, and GPT-6.1 Terra"* | Prompt caching prices B | verbatim |
| M8 | OpenAI models **before** GPT-5.6: *"No additional cache-write charge"*; cached-input rate is model-dependent (see §2) | Prompt caching prices B | verbatim |
| M9 | OpenAI cache-write pricing *"is not an additive fee: input tokens use the uncached-input, cached-input, or cache-write rate."* Each input token is billed at exactly one of the three rates. | Prompt caching prices B | verbatim |
| M10 | The brief's worked example (read 0.05×, write 1.25×) matches **Anthropic Opus 5.5 / Sonnet 5.5** and the OpenAI GPT-6.1/6.2 Sol/Terra/Astra rows. It does **not** hold for most other models (0.1× reads). **The estimator must take multipliers per model, not one global ratio.** | BRIEF + M5–M7 | verbatim (cross-check) |

### 1.3 What breaks a cache
| # | Mechanism | Source | Level |
|---|---|---|---|
| M11 | Switching model loses the cache: *"A new model cannot read the old model's cache"* | BRIEF | brief |
| M11a | OpenAI: `model` *"A different model can use different weights and caching behavior."* Anthropic's pages read do not state cross-model sharing either way. | Prompt caching prices B | verbatim; Anthropic not stated → confirm in experiment E2 |
| M12 | Anthropic: changing the thinking configuration *"always invalidates message blocks"*; *"Changing the output_config.effort value can invalidate message blocks, and on some models tool and system caches too"*; *"Setting effort explicitly to the model's default is equivalent to omitting it and does not invalidate."* | Prompt caching prices A | verbatim |
| M13 | OpenAI: `reasoning.effort` *"Can change model-side reasoning instructions. On supported models, use a configuration update to change effort while preserving the earlier prefix."* | Prompt caching prices B | verbatim |
| M14 | **Consequence of M12 and M13:** "change effort instead of model" (the Auto routers' approach) is **not automatically cache-safe** with these providers. Our experiment E4 measures it. | M12, M13; Auto routers | derived |
| M15 | Anthropic: changing tool definitions invalidates the **entire** cache; changes at each level (tools → system → messages) *"invalidate that level and all subsequent levels."* | Prompt caching prices A | verbatim |
| M16 | OpenAI: *"Cache reuse requires the entire rendered prefix to match."* Compaction (`context_management`) *"Replaces earlier conversation content with a compacted context that can prevent reuse from the first changed token onward."* | Prompt caching prices B | verbatim |
| M17 | Pi compaction inserts a summary entry that replaces older messages in later requests, so the prefix changes and the cache is reset | Pi compaction; BRIEF ("treat a compaction as the cache reset it is") | doc + brief |
| M18 | Prompts below a minimum length are not cached, silently: Anthropic minimum is 512–4,096 tokens by model (512 for Opus 5.5, Sonnet 5.5, Haiku 5.5), and *"Shorter prompts cannot be cached, even if marked with cache_control"*; OpenAI minimum *"1,024 tokens for GPT-5.6 and later"* | Prompt caching prices A; B | verbatim |

### 1.4 Usage reporting (what we compare estimates against)
| # | Mechanism | Source | Level |
|---|---|---|---|
| M19 | Anthropic: *"total_input_tokens = cache_read_input_tokens + cache_creation_input_tokens + input_tokens"*; `input_tokens` is only the part after the last breakpoint. A router that reads `input_tokens` as "all input" undercounts badly. | Prompt caching prices A | verbatim |
| M20 | OpenAI: track `usage.input_tokens_details.cached_tokens` and `cache_write_tokens` (Responses API) | Prompt caching prices B | verbatim (partly truncated) |
| M21 | Pi normalises usage to `{input, output, cacheRead, cacheWrite, cacheWrite1h?, cost{…}}`; *reasoning tokens are already included in `output`* | Pi message types | doc |
| M22 | Pi cache-warming refreshes are recorded as `usage` entries with `kind: "cache_warm"` and **count toward session totals** | Pi session format | doc |

### 1.5 Pi routing behaviour
| # | Mechanism | Source | Level |
|---|---|---|---|
| M23 | `route()` of a virtual model runs before **every** request; `reason` ∈ `user`, `continuation`, `retry`, `direct`. Returning `previous` on continuation keeps caches and thinking signatures valid; switching between turns loses the prompt cache. | Pi virtual models | doc |
| M24 | If the routed model's context window is too small, Pi **compacts before sending** the request | Pi virtual models | doc |
| M25 | Pi drops another model's thinking blocks after a switch | BRIEF | brief → confirm in E2 |
| M26 | When a `pi.setModel()` change takes effect during an agent run is **not documented** | Pi extensions | doc (gap) → experiment E1 |

### 1.6 Gateway (only if OpenRouter is chosen in T01)
| # | Mechanism | Source | Level |
|---|---|---|---|
| M27 | OpenRouter sticky routing: *"Subsequent requests for the same model are routed to the same provider, keeping your cache warm."* Sticky sessions *"expire after 60 minutes of inactivity"*, and if the sticky provider is unavailable OpenRouter *"automatically falls back to the next-best provider"*. That fallback is a silent cache reset. | OpenRouter caching | verbatim |
| M28 | OpenRouter Anthropic caching needs `cache_control` (top-level automatic or per block, max 4 breakpoints); OpenAI caching is automatic | OpenRouter caching | verbatim |
| M29 | OpenRouter reports `usage.prompt_tokens_details.cached_tokens` and `cache_write_tokens`, plus `cache_discount`; *"A cancelled stream usually does not get the cache discount."* | OpenRouter caching | verbatim |
| M30 | Free models (`:free`): 20 requests/min; 50/day with under 10 credits purchased, 1,000/day with at least 10 | OpenRouter limits | verbatim |

### 1.7 Scenario mechanisms outside caching (read 2026-12-09)
| # | Mechanism | Source | Level |
|---|---|---|---|
| M31 | Fields are matched **by name**: *"fields are matched by name."* A field the writer has and the reader lacks is dropped: *"the writer's value for that field is ignored."* A field the reader has, with a default, that the writer lacks is filled in: *"then the reader should use the default value from its field."* With no default: *"an error is signalled."* Together, these mean a field renamed by the writer (old name gone, new name added) is **ignored under its new name and read as the default under its old name, with no error**, whenever the reader's old field has a default. | Avro spec | verbatim (rules); derived (the rename case) |
| M32 | The documented way to survive a rename is an alias on the **reader**: *"if data was written as a record with a field named "x" and is read as a record with a field named "y" with alias "x", then the implementation would act as though "x" were named "y" when reading."* Aliases are optional for an implementation (*"may optionally use aliases"*). Without one, M31 applies. | Avro spec | verbatim |
| M33 | Anthropic rate limits are shared across the organization: *"Limits are set at the organization level."* They are measured in *"requests per minute (RPM), input tokens per minute (ITPM), and output tokens per minute (OTPM) for each model class."* Over a limit: *"you get a 429 error describing which rate limit was exceeded"*, and when the response carries a `retry-after` header, it gives the seconds to wait (not every 429 has one). The algorithm is a token bucket (*"continuously replenished up to your maximum limit"*). Start tier, Haiku 5.5: 4,000 RPM, 2,000,000 ITPM, 400,000 OTPM. | Anthropic rate limits | verbatim |
| M34 | OpenRouter limits do not grow with more keys or accounts: *"Making additional accounts or API keys will not affect your rate limits, as we govern capacity globally."* Whether the limit is counted per key or per account is not stated. | OpenRouter limits | verbatim |
| O4 | **Our observation (F4).** When Pi rejects a route itself, the error assistant message names the **virtual** model as provider/model. In our decision record (verbatim), `"chosen":{"provider":"anthropic","id":"claude-opus-5-5","thinkingLevel":"medium"}` but `"dispatched":{"provider":"copperline","model":"auto","thinkingLevel":null}`, and `error` is Pi's text *"Virtual model copperline/auto routed to anthropic/claude-opus-5-5, which has no credentials."* Pi's docs do not describe this. Seen once, with no provider keys, on Pi 1.8.0. Not yet seen for a provider-side error such as a 429. | T07 smoke test (F4) | observed |

---

## 2. Price snapshot for candidate models (USD per 1M tokens, 2026-12-08)

Only models plausible for our pool are listed. The pool itself is decided in plan.md T01.

| Provider | Model | Input | Cache write | Cache read | Output | Source |
|---|---|---|---|---|---|---|
| Anthropic | Opus 5.5 | 4.00 | 5.00 (5m) / 8.00 (1h) | 0.20 (0.05×) | 20.00 | Prompt caching prices A |
| Anthropic | Sonnet 5.5 | 2.00 | 2.50 / 4.00 | 0.10 (0.05×) | 10.00 | A |
| Anthropic | Haiku 5.5 (≤100k prompt) | 0.10 | 0.125 / 0.20 | 0.01 (0.1×) | 0.50 | A |
| Anthropic | Haiku 5.5 (>100k prompt) | 0.50 | 0.625 / 1.00 | 0.05 | 2.50 | A |
| OpenAI | gpt-6.1-sol | 2.00 | 2.50 (30m) / 5.00 (12h) | 0.10 (0.05×) | 10.00 | B |
| OpenAI | gpt-6.1-terra | 1.00 | 1.25 / 2.50 | 0.05 (0.05×) | 5.00 | B |
| OpenAI | gpt-6-luna | 0.10 | 0.125 / 0.25 | 0.01 (0.1×) | 0.50 | B |
| OpenAI | gpt-5.6-luna | 0.20 | 0.25 / 0.50 | 0.02 (0.1×) | 1.20 | B |
| OpenAI | gpt-5.4-mini (pre-5.6: no write premium) | 0.75 | — | 0.075 | 4.50 | B |

Tiered pricing is a trap the estimator must handle: **Haiku 5.5 costs 5× more per token once a prompt passes 100,000 tokens**, and OpenAI rows double above 272K tokens. A long session can cross a tier without any switch.

---

## 3. Check of the brief's worked example (M10)

The brief takes a 60,000-token warm prefix on a frontier model, a cache read at 0.05× and a cache write at 1.25×, with the cheaper model at one fifth of the price:
- Stay: 60,000 × 0.05 = **3,000** frontier-token-equivalents.
- Switch: 60,000 × 1.25 ÷ 5 = **15,000**, so the switch call is **5× dearer**.

With real prices, Opus 5.5 → Sonnet 5.5 (half price, not a fifth), 60k prefix, input side only:
- Stay on Opus 5.5 (warm): 60,000 × $0.20/M = **$0.0120**
- Switch to Sonnet 5.5 (cold, 5m write): 60,000 × $2.50/M = **$0.1500**, i.e. **12.5× dearer** for that call.
- Each later call saves $0.20 − $0.10 = $0.10/M on cached reads, i.e. $0.006 per call at 60k. The switch premium ($0.138) pays back only after **~23 more cached calls** (ignoring output, which Sonnet also halves, so the real break-even is sooner). This arithmetic becomes a unit test of the cost estimator (plan.md T17).

---

## 4. Not yet confirmed (feeds the experiments)
| Item | Why open | Experiment |
|---|---|---|
| Cross-model cache sharing at Anthropic | Not stated on the pages read | E2 |
| Pi dropping thinking blocks after a switch | Brief states it; not yet seen | E2 |
| Whether effort changes keep the cache for **our** chosen models | Docs say "can invalidate" | E4 |
| OpenAI usage field definitions beyond the truncated quote (M20) | Page section returned in summary only | E5 |
| Real cache lifetime vs nominal (M4a) | "typically" | E6 |
| When `pi.setModel()` takes effect (M26) | Undocumented | E1 |

---

## 5. Scenario → mechanism → source

The Sim Hours mechanism id is the catalog name of the fault planted in the scenario's sealed half. The row says which source shows that behaviour is real, and how closely the source fits our story.

| Scenario (status 2026-12-09) | Sim Hours mechanism | Real-world behaviour it stands for | Source | Fit |
|---|---|---|---|---|
| **S3 `review-on-the-cheap` v2.0.0** on world v0.2.0 (in admission) | `renamed-field-read-as-default` on `router-dispatch` | Task intake publishes routing-task schema v2, which renames the field `floor` to `min_tier`. The dispatch worker still reads v1, where `floor` has the default `standard`. So the value `frontier` sent under `min_tier` is ignored, `floor` is read as `standard` with no error, and payments work runs below its floor. | M31 (rules), M32 (the alias fix) | **The source supports the modelled mechanism, not our implementation.** The Avro spec states both halves verbatim (a writer-only field is ignored; a reader field with a default that the writer lacks takes the default); the rename case is the two rules together. Copperline is fictional, and its task schema is *modelled on* this documented reader behaviour. This is **not** evidence that Copperline, Pi or our plugin uses Avro, and our plugin has no task schema (see PREDICTIONS.md, S3). The scenario's repair (move the reader to schema v2) is the plain fix; M32's alias is the alternative a responder might name. |
| **S1** (planned; not started) | planned: `rate-limit-per-process` | Each Pi runner's router limits only its own requests. The provider's limit is shared (Anthropic: set per organization; OpenRouter: not raised by extra keys or accounts), so parallel runners together pass it and get 429s. | M33, M34, M30 | **Good for the limit** (verbatim: shared, counted per minute, 429 on excess). The "per process" part is our plugin's design: `src/` has no limiter at all (see PREDICTIONS.md). **Not observed by us:** no rate limit has been seen in our runs. O4 (F4) shows only how a Pi-rejected route appears in our decision records (`dispatched` = `copperline/auto`, `chosen` = the physical model). It is no evidence of rate limiting, and using it as background in S1 does not make S1 rest on observed behaviour. |
| **S4** (to be rebuilt; not started) | candidate: `webhook-duplicate-delivery` on `provider-api` | Usage events reach the meter twice, so spend looks doubled. | **None verified yet.** | **Open.** No source read so far says a model provider or OpenRouter delivers usage or billing events more than once. Until one is found and quoted here, S4 must not rest on this mechanism. The supported repair path is also not yet confirmed. |
| *Backups, not submitted:* S1 v1.0.1 `prompt_prefix_changed` | composed `software/` component | A changed system-prompt prefix breaks every prompt cache | M15, M16, M17 | Exact (verbatim cache rules). These drafts failed admission (`no_symptom_checks`), see plan.md T12. |
| *Backup:* S3 v1.0.1 `policy_field_renamed` | composed | Policy key renamed, old key read as default | M31 | Same rule as S3 v2.0.0 |
| *Backup:* S4 v1.0.1 `usage_fields_renamed` | composed | Usage fields renamed, so cached tokens are read as uncached | M19, M20, M21 | Exact for what the fields mean; the rename itself is our scenario |

**Realism: "at least one scenario rests on behaviour you observed yourself".** No current or planned scenario meets this yet. S3 rests on documented behaviour (M31), not on ours, and adding F4 to S1 as background would not change that, because S1's root cause (a shared rate limit) is not what we observed. What we did observe is F3 (a route to a model without usable credentials ends the request with an error, with no silent fallback) and F4 (that error names `copperline/auto`, not the physical model). A scenario qualifies only if its **root cause and first symptom** are this behaviour. For example: one provider's credential stops working, every route to that model fails as in F3, and the error dashboards blame the virtual model as in F4, so the router release looks guilty (decoy). The catalog has a candidate fault (`stale-credential-cache` on a worker, with action `api.rotate_key`); its parameters, fix check and repair must be verified in the catalog before it is used. Our observation covers credentials that were **never set**, not a rotated key. A scenario on it must say that, and it remains unbuilt until verified.

**Where a responder finds the evidence in the world.** Each scenario's evidence comes from components that have an owner and a card in `interim/world/v0.2.0/world.yaml`:
- dispatch health and log: `router-dispatch`, owned by Tomas Reyes;
- queue depth: `pi-task-queue`;
- the change audit: `change-audit`;
- routing and spend dashboards: `copperline-router` and `spend-meter`;
- the price sheet and runbooks: `runbooks`, `kb-price-sheet`.

The price sheet lists real prices with their date (§2).

---

## 6. Sourced facts vs simulated data

The scenarios mix real, sourced behaviour with numbers the Sim Hours engine generates. Nothing in the world or the scenarios is a measurement from a real production system.

| Kind | Examples | Status |
|---|---|---|
| **Sourced (real, cited)** | Cache lifetimes and price multipliers (M1–M10), what breaks a cache (M11–M18), usage fields (M19–M22), rate-limit scope and 429 behaviour (M33, M34), schema-resolution rules (M31, M32), and the price sheet in `kb-price-sheet` (§2, dated 2026-12-08) | Quoted from the documents in the references |
| **Observed by us** | F1–F4 (T07 smoke test, Pi 1.8.0, no keys), including O4 | Logged verbatim in `docs/experiments/2026-12-08-t07-skeleton-smoke.md` |
| **Scaled from sourced values** | World prices `premium_price: 400`, `standard_price: 200`, `economy_price: 10` are Opus 5.5 $4.00, Sonnet 5.5 $2.00 and gpt-6-luna $0.10 per million input tokens in hundredths of a dollar (×100, because the engine takes integers). `cached_price_bp: 500` is the 0.05× cache-read rate (M6, M7). `cache_ttl_min: 5` is Anthropic's default lifetime (M1). | Derived from §2 and M1/M6/M7 |
| **Synthetic (engine-generated or invented)** | Copperline, its people, teams and times. ~900 sessions a day. Task rate (`tasks_per_min`, `rate_per_min: 24`, `batch_per_min: 60`). Queue depths, throughput, log lines, spend curves and every timestamp in a run. The schema field names `floor` and `min_tier`. The 13:10 schema change and the other audit-log rows. | Made up for the simulation; plausible, but not observed anywhere |
| **Simplifications** (listed in `world.yaml`) | One gateway stands for the OpenRouter account in front of Anthropic and OpenAI and bills cache reads at 0.05× for every model (true for Opus/Sonnet 5.5; the economy model's real rate is 0.1×). Four runner processes stand for the Pi fleet. | Stated in the world; known differences from the real systems |

---

## References (§1.1–1.6 opened 2026-12-08; §1.7 sources opened 2026-12-09)
- **Prompt caching prices A**: Anthropic, *Prompt caching*, Claude developer documentation, https://platform.claude.com/docs/en/build-with-claude/prompt-caching (redirected from docs.claude.com); and *Pricing*, https://platform.claude.com/docs/en/about-claude/pricing.
- **Prompt caching prices B**: OpenAI, *Prompt caching*, API documentation, https://developers.openai.com/api/docs/guides/prompt-caching (redirected from platform.openai.com/docs/guides/prompt-caching); and *Pricing*, https://developers.openai.com/api/docs/pricing.
- **OpenRouter caching**: OpenRouter, *Prompt caching*, https://openrouter.ai/docs/features/prompt-caching.
- **OpenRouter limits** (= BRIEF's "Gateway free-tier limits"): OpenRouter, *API limits*, https://openrouter.ai/docs/api-reference/limits.
- **Pi extensions**: Pi 1.8.0, `docs/extensions.md` in the npm package `@earendil-works/pi-coding-agent@1.8.0`.
- **Pi virtual models**: Pi 1.8.0, `docs/virtual-models.md` (same package).
- **Pi message types**: Pi 1.8.0, `docs/message-types.md` (same package).
- **Pi session format**: Pi 1.8.0, `docs/session-format.md` (same package).
- **Pi compaction**: Pi 1.8.0, `docs/compaction.md` (same package).
- **BRIEF**: 10 Academy, *TRP2 Week 1: The Routed Harness* (brief), received 2026-12-08.
- **Auto routers**: OpenRouter, *Auto and Auto Code routers*, as cited by the BRIEF (not opened by us).
- **Avro spec**: Apache Avro, *Specification* 1.12.0, sections "Schema Resolution" (records) and "Aliases", https://avro.apache.org/docs/1.12.0/specification/ (opened 2026-12-09).
- **Anthropic rate limits**: Anthropic, *Rate limits*, Claude developer documentation, https://platform.claude.com/docs/en/api/rate-limits (opened 2026-12-09).
- **OpenRouter limits** (re-opened 2026-12-09 for M34): https://openrouter.ai/docs/api-reference/limits.
- **T07 smoke test (F1–F4)**: our own run, `docs/experiments/2026-12-08-t07-skeleton-smoke.md`, Pi 1.8.0 in image `pi-router-dev:1.8.0`, 2026-12-08.
