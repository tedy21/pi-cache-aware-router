# Verification record (2026-12-11)

What was run, and what it returned. Environment: Linux host, Node 22.23.1, Docker image `pi-router-dev:1.8.0` (Pi 1.8.0, `docker/Dockerfile`), **no provider keys** (no `.env`). Every Pi run below therefore ends with Pi's "no credentials" error after the router has decided; none reached a provider.

## 1. Static checks and unit/integration tests (host)

```
$ npm run check          # prettier --check, eslint (strictTypeChecked), tsc --noEmit, vitest run
All matched files use Prettier code style!
 Test Files  14 passed (14)
      Tests  246 passed (246)
exit 0
```
Mutation checks run during the audit (each made a test fail, then was reverted):
- disable rule E-EASY-TASK in `src/engines/rules.ts` → `rules-engine.test.ts` fails (2 tests + the rule-coverage check);
- `COOLDOWN.turns: 5 → 6` in `policy/policy.yaml` → `policy-doc.test.ts` fails ("COOLDOWN.turns").

## 2. Pi in the container

| Check | Command | Result | Record |
|---|---|---|---|
| `/route`, `/route off`, `/route pin`, receipt | `scripts/route-integration.py` (Pi in RPC mode) | **12/12 PASS** (rerun after this audit's changes) | session `01a266d3-fc62-7302-999d-5bf3d1127259` (`.sandbox/.router/traces/`, + `.receipt.json/.txt`) |
| First-call estimate follows the request size (F8 fix) | `scripts/pi-docker.sh -e /opt/router/src/index.ts --model copperline/auto -p "Reply with the word ok."` | `contextTokens 1309`, `contextTokensSource pi_estimate_tokens`, `shapeSource.newInputTokens estimated_context_minus_prefix`, stay $0.000092 / switch $0.001963 | session `01a266d1-71ee-73b5-a50c-fe8e877bfb66` |
| Engine swap by config (F12) | same, with `ROUTER_POLICY_DIR=/workspace/policy-logistic` (`engine: logistic`) | `plugin_loaded.engine "logistic"`, advice `p(trouble)=0.67 [prior; hardHint +1.50]` | session `01a266c5-3014-70f1-a8ac-51b89e1d09d7` |
| Engine + policy wired (F9) | `-p "Refactor the parser module."` | `hard:refactor` → E-HARD-TASK → COLD-CACHE → Hydrogen/high; prompt text absent from the trace | `docs/experiments/2026-12-11-route-wired.md` |

Traces live in `.sandbox/` (git-ignored, Pi's working folder). They are smoke evidence, not run results.

## 3. Trace audit on the real container traces

```
$ npm run audit:traces -- --min-schema 4
Sessions 3, decisions 4, switches 0; outcomes {"error":4}
Integrity errors: 2
  ERROR 01a266c5…: ran under policy 1.1.0 sha256 422ca6da362a…, audited with 1.1.1 sha256 50d9d9a34784…
  ERROR 01a266d1…: ran under policy 1.1.0 …, audited with 1.1.1 …
Notes: 4   (chose X, answered by copperline/auto: Pi names the virtual model when it rejects a route, F4)
Estimate vs reported usage: 0 completed calls with an estimate
exit 1
```
Both errors are correct: those sessions ran under policy 1.1.0 (and one under the logistic copy), and the policy is now 1.1.1. The audit refuses to judge them under another policy. **Zero completed calls, so estimate-vs-actual drift is unmeasured.**

## 4. Blocked (needs provider keys)
- Any successful provider call: reported usage, cache reads, estimate drift, F13 (true first-request size).
- Harbor with the plugin (T22); A, B, Best on the 5 held-out ids (T27); RESULTS.md (T28); FAILURES.md + Brier (T29); CLAIMS.md, MEMO.md.
- Logistic training (`npm run train:logistic`: 0 examples, refuses; the prior stays).

## 5. Reproduce
```
npm ci --ignore-scripts
npm run check
npm run docker:build                     # pi-router-dev:1.8.0
python3 -I scripts/route-integration.py  # exit 0 = 12 checks pass
npm run audit:traces -- --min-schema 4   # exit 1 when an integrity error is found
```
