import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decide, floorFor } from "../src/policy/decide";
import { loadPolicy } from "../src/policy/load";
import { isTestCommand, pathsIn, SignalCollector } from "../src/signals/collector";

const POLICY = loadPolicy(join(import.meta.dirname, "..", "policy"));
const LIGHTNING = { provider: "openrouter", id: "nvidia/nemotron-3.5-lightning:free" };

let callId = 0;
/** Run one tool call through the collector. */
function tool(c: SignalCollector, name: string, args: object, isError = false, details?: unknown) {
  const id = `call-${String(++callId)}`;
  c.toolStart(id, name, args);
  c.toolEnd(id, name, isError, details);
}
const bash = (c: SignalCollector, command: string, fails = false) => {
  tool(c, "bash", { command }, fails);
};
const edit = (c: SignalCollector, path: string, line: number) => {
  tool(c, "edit", { path, edits: [] }, false, { firstChangedLine: line, diff: "", patch: "" });
};

describe("failed commands in a row", () => {
  it("counts consecutive failures; a success resets it", () => {
    const c = new SignalCollector();
    bash(c, "make build", true);
    bash(c, "make build", true);
    expect(c.snapshot().failedCommandsInARow).toBe(2);
    bash(c, "ls");
    expect(c.snapshot().failedCommandsInARow).toBe(0);
  });

  it("carries across turns (a failure streak does not end at a turn boundary)", () => {
    const c = new SignalCollector();
    bash(c, "python setup.py", true);
    c.turnEnd();
    bash(c, "python setup.py", true);
    expect(c.snapshot().failedCommandsInARow).toBe(2);
  });

  it("ignores failures of non-shell tools", () => {
    const c = new SignalCollector();
    tool(c, "read", { path: "missing.py" }, true);
    expect(c.snapshot().failedCommandsInARow).toBe(0);
  });
});

describe("failing tests", () => {
  it.each([
    "pytest tests/test_x.py -q",
    "python -m pytest -x",
    "python3 -m unittest discover",
    "cd repo && npm test",
    "npm run test -- --watch=false",
    "go test ./...",
    "cargo test",
    "tox -e py311",
    "npx vitest run",
  ])("recognises %j as a test run", (command) => {
    expect(isTestCommand(command)).toBe(true);
  });

  it.each(["ls tests/", "cat pytest.ini", "pip install pytest-cov", "echo latest", "git status"])(
    "does not treat %j as a test run",
    (command) => {
      expect(isTestCommand(command)).toBe(false);
    },
  );

  it("marks a turn whose test command failed; a passing run does not", () => {
    const c = new SignalCollector();
    bash(c, "pytest -q", true);
    c.turnEnd();
    bash(c, "pytest -q");
    c.turnEnd();
    expect(c.snapshot().turns.map((t) => t.testsFailed)).toEqual([true, false]);
  });
});

describe("repeated edit region", () => {
  it("buckets edits by path and 20-line region", () => {
    const c = new SignalCollector();
    edit(c, "src/a.py", 41);
    edit(c, "src/a.py", 60);
    edit(c, "src/a.py", 61);
    tool(c, "write", { path: "src/new.py", content: "" });
    c.turnEnd();
    expect(c.snapshot().turns[0]?.editedRegions).toEqual([
      "src/a.py:41",
      "src/a.py:61",
      "src/new.py:whole",
    ]);
  });

  it("does not count a refused edit", () => {
    const c = new SignalCollector();
    tool(c, "edit", { path: "src/a.py", edits: [] }, true);
    c.turnEnd();
    expect(c.snapshot().turns[0]?.editedRegions).toEqual([]);
  });
});

describe("clean turns (evidence for STEP-DOWN-CLEAN)", () => {
  it("a turn is clean with no failed command and no failing test", () => {
    const c = new SignalCollector();
    bash(c, "ls");
    edit(c, "a.py", 1);
    c.turnEnd();
    bash(c, "grep -r foo .", true);
    c.turnEnd();
    expect(c.snapshot().turns.map((t) => t.clean)).toEqual([true, false]);
  });

  it("keeps only the most recent 20 turns", () => {
    const c = new SignalCollector();
    for (let i = 0; i < 30; i++) c.turnEnd();
    expect(c.snapshot().turns).toHaveLength(20);
  });
});

describe("paths touched (the only input to FLOOR-SENSITIVE)", () => {
  it("file tools give the file; folder tools give the folder", () => {
    expect(pathsIn("edit", { path: "src/payments/charge.py" })).toEqual(["src/payments/charge.py"]);
    expect(pathsIn("grep", { pattern: "x", path: "src/auth" })).toEqual(["src/auth/"]);
    expect(pathsIn("ls", {})).toEqual([]);
  });

  it("a folder tool on a sensitive folder raises the floor", () => {
    const c = new SignalCollector();
    tool(c, "ls", { path: "auth" });
    expect(floorFor(POLICY, c.snapshot().pathsTouched)).not.toBeNull();
  });

  it("shell words count as folders: `cd payments && make` raises the floor", () => {
    const c = new SignalCollector();
    bash(c, "cd payments && make");
    expect(floorFor(POLICY, c.snapshot().pathsTouched)).not.toBeNull();
  });

  it("over-matches on the safe side, never under-matches", () => {
    expect(floorFor(POLICY, pathsIn("bash", { command: "echo auth" }))).not.toBeNull();
    expect(
      floorFor(POLICY, pathsIn("bash", { command: "pytest tests/test_report.py" })),
    ).toBeNull();
  });
});

describe("end to end: collector -> policy", () => {
  function decideOn(c: SignalCollector) {
    const s = c.snapshot();
    return decide(POLICY, {
      reason: "user",
      requestedThinkingLevel: "medium",
      previous: { model: LIGHTNING, thinkingLevel: "medium" },
      recommendation: null,
      mode: { kind: "auto" },
      pathsTouched: s.pathsTouched,
      signals: { failedCommandsInARow: s.failedCommandsInARow, turns: s.turns },
      task: { switches: 0, turnsSinceLastSwitch: null, referenceCostUsd: 0 },
      cacheCold: null,
      estimateTo: () => null,
      isSlow: () => false,
      isUnhealthy: () => false,
    });
  }

  it("two failing test runs in two turns step up (STEP-UP-FAILURES)", () => {
    const c = new SignalCollector();
    bash(c, "pytest -q", true);
    c.turnEnd();
    bash(c, "ls");
    c.turnEnd();
    bash(c, "pytest -q", true);
    c.turnEnd();
    expect(decideOn(c).rule).toBe("STEP-UP-FAILURES");
  });

  it("the same region edited in three turns steps up (STEP-UP-REPEAT)", () => {
    const c = new SignalCollector();
    for (const line of [10, 12, 15]) {
      edit(c, "src/a.py", line);
      bash(c, "python -c 'import a'");
      c.turnEnd();
    }
    expect(decideOn(c).rule).toBe("STEP-UP-REPEAT");
  });

  it("reading a payments file raises the floor (FLOOR-SENSITIVE)", () => {
    const c = new SignalCollector();
    tool(c, "read", { path: "app/payments/models.py" });
    expect(decideOn(c).rule).toBe("FLOOR-SENSITIVE");
  });
});
