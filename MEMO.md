# Memo: should Copperline turn on the router?

**To:** VP of Engineering **Date:** 12 December 2026

**Recommendation: do not turn it on for your engineers yet.** We cannot show that it saves money or keeps quality, and in one of five test tasks it caused a failure. Keep it as a pilot, fix the two problems below, and repeat the test with paid access.

**What happened on the five test tasks**

| | Tasks passed | Cost at list prices | What went wrong |
|---|---|---|---|
| A: strongest model only | 0 of 5 | $0.03 | Google's free daily limit stopped every run; only 7 calls completed |
| B: cheapest model only | 0 of 5 | $0.22 | Rate limits stopped 2 runs early |
| Router | 1 of 5 | $0.17 | The router's own failover ended 1 run |

We used free tiers, so nothing was billed.

**What it saved: not shown.** The strongest model barely ran, so there is nothing fair to compare with. A's low cost means it stopped early, not that it is cheap. The router's one pass is not proof either: it used the cheapest model throughout, and the cheapest-model run on that task was cut off after four calls.

**What it cost.** When the cheap provider said "too many requests", the router moved the conversation to the stronger model after a single refusal. That provider rejected the history because another model had written part of it, and the task ended. Without the router, the same refusal on the same task was retried and work went on.

**Two things to fix first**
1. Retry a rate limit before switching, and check that the new model will accept the conversation.
2. Let the router step up to the stronger model in the middle of a task. Today it can only do so between an engineer's prompts, so a cheap model that gets stuck on a long task stays stuck.

**What would change this advice:** the same test on paid keys, one run at a time, with several runs per task. Five tasks run once cannot detect a small loss of quality.

**What an engineer sees.** Every choice is recorded with the one rule that made it. `/route` explains the latest choices in plain words, and each task ends with a receipt showing the models used, the cost and the cache hit rate. Once the agent opens a file under `payments/` or `auth/`, the router stops using the cheap model for that task. That rule is tested in code, but none of these tasks touched such files.

**How to turn it off.** Type `/route off`. The rest of the session uses the strongest model only. `/route on` turns it back on.

*Evidence: `RESULTS.md` for the figures, `CLAIMS.md` for how sure we are, `KNOWN_GAPS.md` for what is missing.*
