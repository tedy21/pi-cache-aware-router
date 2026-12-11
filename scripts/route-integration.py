#!/usr/bin/env python3
"""Container integration test for /route, /route off, /route pin and the receipt (plan T21, BRIEF R7).

Runs pinned Pi in Docker (scripts/pi-docker.sh) in RPC mode with the router loaded, sends prompts
and /route commands one at a time, then checks what the engineer saw (notify events), the decision
records and the receipt files. Works without provider keys: the model calls fail with "no
credentials", but every decision is still made and recorded.

    scripts/route-integration.py          exit 0 = all checks passed
"""
import json
import pathlib
import subprocess
import sys
import threading
import time

REPO = pathlib.Path(__file__).resolve().parent.parent
TRACES = REPO / ".sandbox" / ".router" / "traces"
OFF_MODEL = "google/gemini-4-hydrogen"
START_MODEL = "openrouter/nvidia/nemotron-3.5-lightning:free"
TIMEOUT_S = 120


class Pi:
    def __init__(self) -> None:
        self.proc = subprocess.Popen(
            [str(REPO / "scripts" / "pi-docker.sh"), "-e", "/opt/router/src/index.ts",
             "--model", "copperline/auto", "--mode", "rpc"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1,
        )
        self.records: list[dict] = []
        self.cond = threading.Condition()
        threading.Thread(target=self._read, daemon=True).start()
        self.stderr: list[str] = []
        threading.Thread(target=self._read_err, daemon=True).start()

    def _read(self) -> None:
        assert self.proc.stdout is not None
        for line in self.proc.stdout:
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                continue
            with self.cond:
                self.records.append(record)
                self.cond.notify_all()

    def _read_err(self) -> None:
        assert self.proc.stderr is not None
        for line in self.proc.stderr:
            self.stderr.append(line)

    def wait_for(self, predicate, start: int) -> dict:
        deadline = time.time() + TIMEOUT_S
        with self.cond:
            while True:
                for record in self.records[start:]:
                    if predicate(record):
                        return record
                left = deadline - time.time()
                if left <= 0 or self.proc.poll() is not None:
                    raise TimeoutError(f"no matching record; stderr: {''.join(self.stderr)[-2000:]}")
                self.cond.wait(left)

    def prompt(self, message: str, rid: str) -> list[str]:
        """Send one prompt, wait until it is done, return the notify texts it produced."""
        start = len(self.records)
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps({"id": rid, "type": "prompt", "message": message}) + "\n")
        self.proc.stdin.flush()
        response = self.wait_for(lambda r: r.get("type") == "response" and r.get("id") == rid, start)
        if not response.get("success"):
            raise RuntimeError(f"{message!r} rejected: {response}")
        if response.get("data", {}).get("disposition") == "started":
            self.wait_for(lambda r: r.get("type") == "agent_settled", start)
        with self.cond:
            return [
                r.get("message", "")
                for r in self.records[start:]
                if r.get("type") == "extension_ui_request" and r.get("method") == "notify"
            ]

    def close(self) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.close()
        self.proc.wait(timeout=TIMEOUT_S)


def main() -> int:
    started = time.time()
    failures: list[str] = []

    def check(ok: bool, what: str) -> None:
        print(("PASS " if ok else "FAIL ") + what)
        if not ok:
            failures.append(what)

    pi = Pi()
    try:
        seen = pi.prompt("/route", "r1")
        check(any("No routed calls yet" in t for t in seen), "/route before any call says so")

        pi.prompt("Reply with the word ok.", "r2")

        seen = pi.prompt("/route off", "r3")
        check(any(f"Routing is off: every call now goes to {OFF_MODEL}" in t for t in seen),
              "/route off confirms the off model")

        pi.prompt("Reply with the word ok.", "r4")

        seen = pi.prompt("/route pin openai/gpt-9", "r5")
        check(any("openai/gpt-9 is not an allowed model" in t for t in seen),
              "/route pin refuses a model the policy does not allow")

        seen = pi.prompt("/route", "r6")
        text = "\n".join(seen)
        print("--- /route ---\n" + text)
        check("Routing off" in text and "by OFF" in text and "by START" in text,
              "/route explains both decisions in plain words")

        seen = pi.prompt("/route receipt", "r7")
        text = "\n".join(seen)
        print("--- /route receipt ---\n" + text)
        check("Pinned-A ESTIMATE" in text and "Written to" in text,
              "/route receipt shows the labelled pinned-A estimate and the file")
    finally:
        pi.close()

    traces = [p for p in TRACES.glob("*.jsonl") if p.stat().st_mtime >= started]
    check(len(traces) == 1, f"one trace file for this session ({len(traces)})")
    if traces:
        trace = traces[0]
        decisions = [json.loads(l) for l in trace.read_text().splitlines() if '"decision"' in l]
        decisions = [d for d in decisions if d["type"] == "decision"]
        rules = [d["policy"]["rule"] for d in decisions]
        chosen = [f'{d["chosen"]["provider"]}/{d["chosen"]["id"]}' for d in decisions if d["chosen"]]
        print(f"decisions: rules={rules} chosen={chosen}")
        check(rules == ["START", "OFF"], "decision rules are START then OFF")
        check(chosen == [START_MODEL, OFF_MODEL], "START on the start model, OFF on the off model")
        check(decisions[-1]["policy"]["mode"] == {"kind": "off"}, "the OFF record carries mode off")
        receipt = trace.with_suffix("").with_name(trace.stem + ".receipt.json")
        check(receipt.exists(), f"receipt file written at shutdown ({receipt.name})")
        if receipt.exists():
            r = json.loads(receipt.read_text())
            check(r["pinnedAEstimate"]["label"] == "estimate" and r["modeAtEnd"] == {"kind": "off"},
                  "receipt: pinned-A labelled estimate, mode off at the end")
            # Without keys the first call fails. Pi's `previous` names only the latest SUCCESSFUL
            # response, so the OFF call has no previous model: nothing was cached, nothing lost,
            # and it is correctly not counted as a switch (F10). With keys this becomes 1.
            completed = r["calls"]["completed"]
            check(r["calls"]["decisions"] == 2 and r["switches"] == (1 if completed > 0 else 0),
                  f"receipt: 2 decisions, {1 if completed > 0 else 0} switch(es)")

    print(f"\n{'ALL PASSED' if not failures else f'{len(failures)} FAILED'}")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
