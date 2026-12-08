# T07 smoke test: router loads in Pi 1.8.0 and writes traces (2026-12-08)

**Goal:** show that Pi 1.8.0 loads the extension, calls `route()` before a request, and that each decision is written as one JSONL record, including when the request fails.

**Setup:** image `pi-router-dev:1.8.0` (`docker/Dockerfile`), router `src/` mounted read-only, **no provider keys** (T01 not decided yet).

## 1. Pi lists the virtual model
```
$ scripts/pi-docker.sh -e /opt/router/src/index.ts --list-models copperline
provider    model  context  max-out  thinking  images
copperline  auto   0        0        yes       yes
```
`context 0` / `max-out 0`: we declare no limits on the virtual model, so Pi shows them as unknown until the first physical response (Pi virtual models doc: "Unset limits are unknown").

## 2. One request through the router, without credentials
```
$ ROUTER_DEFAULT_MODEL=anthropic/claude-opus-5-5 scripts/pi-docker.sh \
    -e /opt/router/src/index.ts --model copperline/auto -p "Reply with the word ok."
Virtual model copperline/auto routed to anthropic/claude-opus-5-5, which has no credentials.
```

Trace written to `.sandbox/.router/traces/<session>.jsonl` (2 records, verbatim):
```json
{"type":"plugin_loaded","schemaVersion":1,"ts":"2026-12-08T13:04:00.334Z","sessionId":"01a255c0-f875-76f3-86f1-251ddb801f4e","routerVersion":"0.0.1","piVersion":"1.8.0","engine":"skeleton-stay","defaultModel":{"provider":"anthropic","id":"claude-opus-5-5"}}
{"type":"decision","schemaVersion":1,"ts":"2026-12-08T13:04:00.349Z","sessionId":"01a255c0-f875-76f3-86f1-251ddb801f4e","seq":1,"engine":{"name":"skeleton-stay","inputs":{"reason":"user","requestedThinkingLevel":"medium","previous":null,"contextTokens":null,"messageCount":2,"secondsSinceLastRequestStart":null},"output":{"model":{"provider":"anthropic","id":"claude-opus-5-5"},"thinkingLevel":"medium","confidence":1,"rule":"START-DEFAULT","why":"No earlier response in this session, so started on the configured default anthropic/claude-opus-5-5."}},"policy":{"rule":"START-DEFAULT","outcome":"not_implemented"},"previous":null,"chosen":{"provider":"anthropic","id":"claude-opus-5-5","thinkingLevel":"medium"},"switched":false,"loses":[],"estimate":null,"requestDurationMs":2,"outcome":"error","error":"Virtual model copperline/auto routed to anthropic/claude-opus-5-5, which has no credentials.","dispatched":{"provider":"copperline","model":"auto","thinkingLevel":null},"actual":{"uncachedInput":0,"cacheRead":0,"cacheWrite":0,"cacheWrite1h":null,"output":0,"reasoningSubsetOfOutput":null,"piCatalogCostUsd":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}}}
```

## Findings
| # | Finding | Evidence level |
|---|---|---|
| F1 | Pi 1.8.0 loads the extension from a read-only mount and registers `copperline/auto` | observed |
| F2 | `route()` runs for a print-mode request with `reason: "user"`; the `plugin_loaded` record carries Pi's own `VERSION` (1.8.0) | observed |
| F3 | Routing to a model without credentials ends the request with an error, as Pi's docs say; the router records `outcome: "error"` with Pi's message, no silent fallback | observed (matches doc) |
| F4 | **Not in the docs:** when Pi rejects the route itself, the error assistant message names the **virtual** model (`copperline/auto`) as provider/model, not the physical one. So `dispatched` can differ from `chosen`; analysis must not assume they match | observed |

## Not shown yet (needs provider keys, T01/T05)
- A completed response with real cache usage (`cacheRead`, `cacheWrite`).
- Whether `dispatched` names the physical model on success (docs say it does).
