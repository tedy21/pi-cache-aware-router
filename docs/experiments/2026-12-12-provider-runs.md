# First provider-backed runs: what the providers did (2026-12-12)

Source: Pi session files and decision traces under `runs/` (policy 1.3.0). Every figure below can be recomputed from them.

## F21: Gemini 4 Hydrogen's free tier is 20 requests a day, and the docs do not say so
Google's rate-limit page has no free-tier row for this model (read 2026-12-09, `docs/MODEL_CHOICE.md` §2). The API's error gives the number:

> `Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-4-hydrogen, description: Generate content requests per day limit exceeded on Free Tier.` … `quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier`

Evidence: `runs/heldout/A/copier-org__copier-2646/20261212T161929Z/pi-session.jsonl` (the only assistant message).

Consequence: one SWE-rebench task needs more calls than a whole day's quota, so configuration A could not run properly on this tier. Pi did not retry the daily-quota 429; it did retry the 503 in `runs/heldout/A/pyinfra-dev__pyinfra-1679_interface/` three times.

## F22: NVIDIA reports cached tokens in blocks of 2,112
On every NVIDIA call we hold, `cacheRead` is a whole multiple of 2,112. On a follow-up call it equals `floor((previous input + previous output) / 2112) × 2112` almost without exception. Recompute with `npm run cache:blocks`.

We found no NVIDIA documentation of this block size (not searched exhaustively).

Consequence for the router: the estimator assumes the whole previous prompt is warm, so it prices the part after the last full block too cheaply. That is the main reason stay estimates are low on short sessions, and why the error shrinks as the session grows (a block is a smaller share of a longer prompt). In the tuning Best run the median signed cost error was 38% on calls 1 to 20, 17% on calls 21 to 60 and 7% on calls 61 to 107 (`npm run audit:traces`); the estimate was too low on 87 of 107 calls. The held-out Best runs show the same shape: see CLAIMS.md.

## F23: the first request is about 1,800 to 2,750 tokens, not ~33,000
The first call of each run in `runs/` reports about 1,800 to 2,750 input tokens where a provider answered. The program's note gave about 33K (F13). Pi's estimate for the tuning Best run was 2,079 against 2,534 reported.

## F24: in a single-prompt run, no step-up rule can fire
Pi gives `reason: "continuation"` to every call after the first in a prompt. The policy checks STAY-CONTINUATION before the step-up rules. In the tuning Best run (`runs/tune/Best/BerriAI__litellm-14715/20261212T135428Z/`), the engine reported trouble (`E-TROUBLE`) on 16 of 107 calls and the policy's own step-up condition was met on 2, and all of them stayed. In the held-out Best runs the engine reported trouble on 22 of 275 calls and the step-up condition was met on 8; all stayed too. See KNOWN_GAPS G-021.

## F25: Gemini 4 Hydrogen refuses a conversation that contains another model's tool calls
In `runs/heldout/Best/copier-org__copier-2646/20261212T173255Z/`, decision 33 switched from Nemotron to Hydrogen. Google answered HTTP 400:

> `Function call is missing a thought_signature in functionCall parts. This is required for tools to work correctly` … `function call default_api:bash, position 2`

Pi 1.8.0 sent the other model's tool calls without that signature. It happened again in a separate session, `traces/demo/01a26b7c-a16b-77af-89c8-e028e06f6fa1.jsonl` decision 5 (see F27): two sessions, the same refusal. The brief says Pi drops another model's thinking blocks after a switch; with this provider the loss is not only quality, the request is refused.

The same record shows that **a model change takes effect at the next LLM call** with a real provider: decision 32 went to NVIDIA, decision 33 chose Google, and Google's own API answered it.

## F26: one 429 ended the router's run, two did not end B's
Both B and Best got NVIDIA 429s on `copier-2646` at 17:35 to 17:36 UTC while running at the same time. In B, Pi retried on the same model and the run continued. In Best, FAILOVER rests a model after one 429, so the retry went to Gemini (F25). See KNOWN_GAPS G-023 and G-027.

Running both at once is not the whole explanation. After Best had finished, B ran alone and still got 17 NVIDIA 429s on `sigma67__ytmusicapi-909_interface` (18:02 to 18:05 UTC, at most 13 calls in any minute) and 4 on `olofk__fusesoc-776_interface` (18:09 UTC), and both runs ended there. That is far below the roughly 40 requests a minute forum users report, so the key probably has another limit as well. We do not know what it is: the error body gives no detail.

## F27: a sub-task with a real provider (demonstration, not a result)
`scripts/demo-subtask-compaction.py` runs Pi in the container and **asks** the model to use `routed_subtask`, so it shows how the router handles a sub-task, not that a model would choose one. Two attempts, both kept in `traces/demo/`:

- `01a26b7c…`: the sub-task completed. The child got a 752-character spec and nothing else, was routed by START to Nemotron, and made 4 calls (10,702 uncached + 12,672 cached input, 599 output, $0.0010 at list prices). The parent's next call still read 2,112 tokens from cache, so the parent's cache survived. The child's answer was only 19 characters, so the work was poor. Its estimate covered only the first call's spec (188 tokens), far below the real total. The next prompt then hit an NVIDIA 429, and the failover to Gemini was refused as in F25.
- `01a26b79…`: the machine lost its network during the child's work (connect timeouts to both providers). The sub-task is recorded as an error, and once both models were resting the router failed loudly.

The script also asks for a compaction. Pi declined both times ("session too small"). `scripts/demo-compaction.py` then tried three more times with a lower `keepRecentTokens`, all kept in `traces/demo/`:

- `01a26b85-1e46…`: Pi ignored the setting because the folder was not trusted ("session too small").
- `01a26b85-b93b…` and `01a26b89…`: after three quick calls NVIDIA answered 429, the failover to Gemini met its daily quota, and no healthy model was left. Pi's compaction request goes through the router too, so it failed with the same clear error.

**We therefore have no real compaction record.** That a compaction makes the next call cold is shown by tests only.

## Correction: the tuning B run was not waiting for its first answer
Earlier notes said configuration B on `BerriAI__litellm-14715` "waited 35 minutes for its first NVIDIA response". **That was wrong.** Its session file shows 244 completed calls and 1 provider error ("Internal server error") over about 33 minutes; the Pi process was then killed (exit 137) while still working. It has no verifier reward.
