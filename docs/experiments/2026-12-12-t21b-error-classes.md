# T21b (part 1): FAILOVER by error class (2026-12-12)

**Goal:** apply the 10x free-keys guide's error advice in the router: 413 → move at once (a retry cannot help), 429 → Pi backs off, then the next model or key, 503 → retry, then move. Record each class in the trace.

**What changed (policy 1.2.0, trace schema v5):**
- `src/policy/errors.ts` reads the class from Pi's error text. Pi's `request.failed` and `message_end` carry `errorMessage`, not an HTTP status. The classes are `too_large`, `rate_limited`, `auth`, `overloaded` and `other`.
- `src/policy/trackers.ts`: `too_large`, `rate_limited` and `auth` rest the model after ONE error, for 600 s, 60 s and 3600 s. `overloaded` and `other` rest it after `errors_before_cooldown: 2`, for 60 s, as before.
- Each decision record has `errorClass`.

**Tests:** `test/errors.test.ts` (classifier on 15 message shapes, rest times per class) and `test/session.test.ts` (503 needs two errors, 429 rests after one, 413 on economy moves the retry up to frontier at once). `npm run check`: 271 passed.

**Container check (no keys):**
```
$ scripts/pi-docker.sh -e /opt/router/src/index.ts --model copperline/auto -p "Fix the typo in README."
Virtual model copperline/auto routed to openrouter/nvidia/nemotron-3.5-lightning:free, which has no credentials.
trace 01a266f6-….jsonl: plugin_loaded schema 5, policy 1.2.0
                        decision START → nemotron-3.5-lightning:free, outcome error, errorClass auth
```

## Findings
| # | Finding | Evidence |
|---|---|---|
| F17 | Pi's own "no credentials" routing error is classed `auth`, so that route rests for the session instead of being retried | container run above |

**Not built (part 2, G-017):** several keys per provider. A second key needs a second Pi provider id (`pi.registerProvider`) listed in the same tier. Until then, with one model per tier, a 429 on economy moves the retry to frontier, and a 429 on frontier fails the request loudly. **Not seen:** a real 413, 429 or 503 from a provider. That needs keys, and only then can the classifier be checked against real message text.
