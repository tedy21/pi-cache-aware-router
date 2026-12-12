#!/usr/bin/env python3
"""Provider-backed demonstration of a sub-task and a compaction (not a result; not in RESULTS.md).

    PI_SANDBOX=<work folder with a few source files> python3 -I scripts/demo-subtask-compaction.py

The prompts ASK the model to use the sub-task tool, so this shows how the router handles one, not
that a model would choose it. Traces land in $PI_SANDBOX/.router/traces/.
"""
import importlib.util
import json
import pathlib
import sys

spec = importlib.util.spec_from_file_location(
    "ri", pathlib.Path(__file__).resolve().parent / "route-integration.py"
)
assert spec is not None and spec.loader is not None
ri = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ri)
ri.TIMEOUT_S = 400

pi = ri.Pi()
try:
    pi.prompt(
        "Use the routed_subtask tool exactly once. Goal: list the exported functions in "
        "/workspace/decide.ts with one line each. Give the file path in the spec and ask for a "
        "short bullet list. Then repeat its answer.",
        "p1",
    )
    pi.prompt(
        "Read /workspace/decide.ts, /workspace/estimator.ts and /workspace/session.ts in full, "
        "one after the other. Then say in two sentences what they do.",
        "p2",
    )
    start = len(pi.records)
    pi.proc.stdin.write(json.dumps({"id": "c1", "type": "compact"}) + "\n")
    pi.proc.stdin.flush()
    answer = pi.wait_for(lambda r: r.get("type") == "response" and r.get("id") == "c1", start)
    print("compact:", "ok" if answer.get("success") else answer)
    pi.prompt("In one sentence: which of those files decides the model?", "p3")
finally:
    pi.close()
sys.exit(0)
