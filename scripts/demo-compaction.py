#!/usr/bin/env python3
"""Provider-backed demonstration of a compaction (not a result; not in RESULTS.md).

    PI_SANDBOX=<folder with decide.ts, estimator.ts and .pi/settings.json> \
        python3 -I scripts/demo-compaction.py

The settings file lowers Pi's compaction.keepRecentTokens to 1000 so that a short session can be
compacted. Traces land in $PI_SANDBOX/.router/traces/.
"""
import importlib.util
import json
import pathlib

spec = importlib.util.spec_from_file_location(
    "ri", pathlib.Path(__file__).resolve().parent / "route-integration.py"
)
assert spec is not None and spec.loader is not None
ri = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ri)
ri.TIMEOUT_S = 240

# Trust the demo folder's .pi/settings.json: Pi ignores project settings otherwise.
popen = ri.subprocess.Popen
ri.subprocess.Popen = lambda cmd, **kw: popen([*cmd, "--approve"], **kw)

pi = ri.Pi()
try:
    pi.prompt("Read /workspace/decide.ts in full. Say in one sentence what it does.", "p1")
    pi.prompt("Read /workspace/estimator.ts in full. Say in one sentence what it does.", "p2")
    start = len(pi.records)
    pi.proc.stdin.write(json.dumps({"id": "c1", "type": "compact"}) + "\n")
    pi.proc.stdin.flush()
    answer = pi.wait_for(lambda r: r.get("type") == "response" and r.get("id") == "c1", start)
    print("compact:", json.dumps(answer)[:600])
    pi.prompt("In one sentence: which of the two files decides the model?", "p3")
finally:
    pi.close()
