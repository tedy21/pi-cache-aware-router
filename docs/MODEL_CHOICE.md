# Model choice: A and B (plan.md T01)

Status: **recommendation, not yet confirmed by our own runs.** The run evidence (section 3) is empty until keys exist and T05 runs.
Evidence labels: **[doc]** published page · **[run]** our own observation · **[tutor]** the program's free-keys note (8 Dec 2026), not ours · **[assume]** unverified.

## 1. Recommendation

| | A: higher tier | B: lower tier, the default |
|---|---|---|
| Model | Gemini 4 Hydrogen (`gemini-4-hydrogen`) | Nemotron 3.5 Lightning (`nvidia/nemotron-3.5-lightning:free`) |
| Route | Google AI Studio, direct (Pi provider `google`, `GEMINI_API_KEY`) | OpenRouter `:free` (Pi provider `openrouter`, `OPENROUTER_API_KEY`) |
| Company / API provider | Google / Google | NVIDIA / OpenRouter (a different company and a different API) |
| Reference price, in / out per 1M | $1.50 / $7.50 [doc, 2026-12-09] | $0.02–0.07 / $0.096–0.20 across OpenRouter's listed hosts [doc, 2026-12-09]; Pi 1.8.0 catalog: $0.05 / $0.16 |
| Actual price | $0 (free tier) | $0 (`:free`) |

**Price gap (High ÷ Low), using the dearest B host so the gap holds whichever host serves `:free`:**
input 1.50 ÷ 0.07 = **21.4×**, output 7.50 ÷ 0.20 = **37.5×**. Both are ≥3. At Pi's catalog price: 30× / 46.9×.

### Why not Nemotron 3 Ultra as B (the tutors' pair)
Ultra passed the tutors' invoice tool test and Lightning did not [tutor], so Ultra is the better coder. But its 3× gap against Hydrogen depends on which host's price you quote [doc, 2026-12-09]:

| Ultra price quoted | In / out | Hydrogen ÷ Ultra (in / out) | ≥3 on both? |
|---|---|---|---|
| Cheapest OpenRouter host (KT) | $0.25 / $2.00 | 6.0× / 3.75× | yes |
| Pi 1.8.0 catalog | $0.50 / $2.15 | **3.00×** / 3.49× | only just |
| DeepInfra (dearest listing) | $0.75 / $3.30 | 2.0× / 2.27× | **no** |

A pair that passes only under some readings of "the published price" is a grading risk. Lightning passes under every reading.
**Option to check:** Ultra becomes safe if A is a dearer Gemini. Gemini 4 Neon at $3 / $15 (Pi catalog) gives ≥4.0× / ≥4.5× even at Ultra's dearest listing. Whether Neon is on the free tier was **not checked**.

### Trade-off to accept
Lightning picked the right tool but computed the wrong total in the tutors' test [tutor]. Config B (pinned Lightning) will probably pass fewer held-out tasks. That is acceptable: the router's job is to send routine calls to B and step up to A on failure signals, and RESULTS.md reports B's weakness as it is.

## 2. Limits that shape the plan

| Route | Limit | Source | Consequence |
|---|---|---|---|
| OpenRouter `:free` | 20 req/min; **50 req/day** if under $10 of credits ever bought, 1,000/day at $10+ | [doc] OpenRouter limits, 2026-12-09 | **The binding constraint.** One SWE-rebench task is likely tens of calls [assume], so 50/day may not cover even one B-pinned task a day. Buying $10 of credits is money spent, so check with the tutors whether it breaks the $0 rule before doing it. |
| OpenRouter | "Making additional accounts or API keys will not affect your rate limits" | [doc] | A second OpenRouter key adds nothing. Do not create extra accounts. |
| Gemini free tier | Hydrogen has **no published free-tier RPM/TPM/RPD row**; "Rate limits are applied per project, not per API key." Daily quota resets at midnight Pacific. | [doc] Gemini rate limits, 2026-12-09 | Read the real numbers from the AI Studio dashboard. A second key helps only if it sits in a **second project**. Check Google's terms before splitting usage across projects. |
| Gemini free tier | Free-tier content "used to improve our products" | [doc] | Use only public task repos (SWE-rebench is public). |
| Gemini direct | `generateContent` returned 503s before it worked | [tutor] | The 503 path in the router is tested, not hypothetical. |
| Gemini 3.8 Flash | Price doubles on 2027-01-01 | [doc] | Not in our pair; noted in case it is added to the higher tier. |

## 3. Evidence from our own runs (fill in at T05; nothing here is claimed yet)

| Check | A: Hydrogen | B: Lightning `:free` |
|---|---|---|
| Date run | | |
| Full first Pi request accepted (input tokens reported) | | |
| One tool call completed end to end | | |
| Usage reported: input / cacheRead / output | | |
| Errors seen (413 / 429 / 503) and how often | | |
| Limits read on the dashboard (RPM, RPD, TPM) | | |
| Run file | `docs/experiments/…` | `docs/experiments/…` |

If either route rejects the full first request, it is replaced, whatever its price (fallback order for B: Nemotron 3 Ultra with a dearer A; for A: Gemini 4 Neon if it is on the free tier).

## 4. Sources (checked 2026-12-09)
- Gemini pricing: https://ai.google.dev/gemini-api/docs/pricing (redirects to aistudio.google.com/docs/pricing)
- Gemini rate limits: https://ai.google.dev/gemini-api/docs/rate-limits (redirects to aistudio.google.com/docs/rate-limits)
- OpenRouter models: https://openrouter.ai/nvidia/nemotron-3.5-lightning, https://openrouter.ai/nvidia/nemotron-3-ultra-550b-a55b
- OpenRouter limits: https://openrouter.ai/docs/api-reference/limits
- Pi 1.8.0 catalog: `node_modules/@earendil-works/pi-ai/dist/providers/data/{google,openrouter}.json`
