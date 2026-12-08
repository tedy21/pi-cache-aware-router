# SOURCES: where each mechanism comes from

Every mechanism used in the world, the scenarios and the router is listed here with its source **alias** (full references at the end). All pages were read on **2026-12-08**. Prices change often; the numbers below are a snapshot from that date.

**Evidence levels**
- **[verbatim]**: quoted from the page as fetched.
- **[page-summary]**: from a part of the page that the fetch tool returned only in summary. Plausible but not quoted; it must be confirmed before a graded claim rests on it.
- **[brief]**: stated in the TRP2 Week 1 brief.
- **[observed]**: seen in our own runs (log in `docs/experiments/`). *None yet: waits on provider access (plan.md T01, T08).*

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
| M6 | Anthropic cache **read**: *"0.1x base input price on most models"*; **0.05× on Opus 5.5 and Sonnet 5.5**; 0.025× on Fable 5.1/5.2 and Mythos 5.1/5.2 | Prompt caching prices A | verbatim |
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

## References (all opened 2026-12-08)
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
