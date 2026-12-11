# T16: policy files load in Pi 1.8.0, and a broken policy stops the router (2026-12-11)

**Goal:** show that the router reads `policy/policy.yaml` + `policy/prices.yaml` inside the Pi container, records which policy it runs under, and refuses to load when either file is invalid.

**Setup:** image `pi-router-dev:1.8.0`; `src/`, `policy/` and `node_modules/yaml` mounted read-only under `/opt/router` (`scripts/pi-docker.sh`); **no provider keys**.

## 1. Pi lists the virtual model with the shipped policy
```
$ scripts/pi-docker.sh -e /opt/router/src/index.ts --list-models copperline
provider    model  context  max-out  thinking  images
copperline  auto   0        0        yes       yes
```

## 2. The first request goes to the policy's start model
```
$ scripts/pi-docker.sh -e /opt/router/src/index.ts --model copperline/auto -p "Reply with the word ok."
Virtual model copperline/auto routed to openrouter/nvidia/nemotron-3.5-lightning:free, which has no credentials.
```
`start.tier: economy` → its first model. The error is expected (no keys). The `plugin_loaded` record (trace schema v2):
```
{"type":"plugin_loaded","schemaVersion":2,"ts":"2026-12-11T12:54:31.440Z","sessionId":"01a2652b-5daa-72e8-bc00-c68d24395612","routerVersion":"0.0.1","piVersion":"1.8.0","engine":"skeleton-stay","defaultModel":{"provider":"openrouter","id":"nvidia/nemotron-3.5-lightning:free"},"policy":{"version":"1.0.0","pricesVersion":"2026-12-09","sha256":"32f773f92570f42780de4c5d845c21dfda0a007c14e66319a76f0e602c24daab"}}
```
The sha256 matches the one computed on the host from the same two files (`sha256(policy.yaml ‖ \0 ‖ prices.yaml)`), so a trace can be tied to the exact policy bytes.

## 3. A misspelt rule id stops the router
A copy of the policy with `FLOOR-SENSITIVE` renamed to `FLOOR-SENSITVE` (and its `min_tier` misspelt), loaded with `ROUTER_POLICY_DIR=/workspace/badpolicy`:
```
  - rules: missing "FLOOR-SENSITIVE"
  - rules: unknown key "FLOOR-SENSITVE" (misspelt?)
Warning: No models available. ...
```
The extension fails to load, so `copperline/auto` does not exist and no request can be routed under a policy that lost its floor. The `min_tier` typo is not reported in the same run: meaning checks (tier names, prices) run only once the shape is valid.

## Findings
| # | Finding | Evidence |
|---|---|---|
| F5 | Pi 1.8.0 resolves an extension's npm import (`yaml`) from `node_modules` next to the extension's folder, and `import.meta.url` works under Pi's loader | observed (sections 1–2) |
| F6 | When an extension throws at load, Pi prints the error and **keeps running without it**. A run that asks for `--model copperline/auto` then has no such model; it does not silently fall back to the router | observed (section 3) |
| F7 | TypeBox 1.3.27 does not escape `/` in JSON-pointer error paths, so model-id keys like `google/gemini-4-hydrogen` split apart; the loader resolves paths against the data instead | observed (unit test, `test/policy.test.ts`) |

Unit tests: `test/policy.test.ts`, 23 tests: the shipped files load, and each kind of invalid config is rejected with its message.
