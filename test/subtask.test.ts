/**
 * Sub-task routing (plan T24). The child process is a stub (session tests) or the SYNTHETIC
 * test/fixtures-bin/fake-pi.mjs (process test); no model is called. What is real: the policy, the
 * engine, the spec rendering, the argument list and the JSON-line parsing.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createEngine } from "../src/engines/index";
import { RouterSession } from "../src/session";
import type { SubtaskRunner } from "../src/session";
import type { ChildResult } from "../src/subtask/run";
import { childArgs, parseChildLine, runChild } from "../src/subtask/run";
import type { SubtaskSpec } from "../src/subtask/spec";
import { READ_ONLY_TOOLS, renderSpec, specSha256 } from "../src/subtask/spec";
import type { DecisionRecord, SubtaskRecord } from "../src/trace/schema";
import { formatModel } from "../src/types";
import {
  FakeClock,
  MemorySink,
  OPUS,
  SONNET,
  assistantResult,
  routeInput,
  testPolicy,
} from "./fixtures";

const POLICY = testPolicy();
const FAKE_PI = join(import.meta.dirname, "fixtures-bin", "fake-pi.mjs");

const SPEC: SubtaskSpec = {
  goal: "List the functions that call parse_config.",
  context: "The repo is a Python CLI. parse_config lives in cli/config.py.",
  files: ["cli/config.py"],
  deliverable: "A list of file:function pairs.",
  readOnly: true,
};

function childOk(provider: string, model: string, text = "done"): ChildResult {
  return {
    calls: [
      {
        provider,
        model,
        stopReason: "stop",
        errorMessage: null,
        usage: {
          input: 1_000_000,
          output: 100_000,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 1_100_000,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      },
    ],
    finalText: text,
    exitCode: 0,
    aborted: false,
    spawnError: null,
    stderrTail: "",
  };
}

function setup() {
  const sink = new MemorySink();
  const clock = new FakeClock();
  const session = new RouterSession("s", {
    sink,
    now: clock.now,
    policy: POLICY,
    engine: createEngine(POLICY),
  });
  const requests: Parameters<SubtaskRunner>[0][] = [];
  const runner: SubtaskRunner = (request) => {
    requests.push(request);
    clock.advance(5);
    return Promise.resolve(childOk(request.model.provider, request.model.id));
  };
  const subtasks = () => sink.records.filter((r): r is SubtaskRecord => r.type === "subtask");
  const decisions = () => sink.records.filter((r): r is DecisionRecord => r.type === "decision");
  return { sink, session, runner, requests, subtasks, decisions, clock };
}

describe("the written spec is the child's whole context", () => {
  it("renders goal, context, files and deliverable, and nothing else", () => {
    const prompt = renderSpec(SPEC);
    for (const part of [SPEC.goal, SPEC.context, "- cli/config.py", SPEC.deliverable]) {
      expect(prompt).toContain(part);
    }
    expect(prompt).toContain("must not change anything");
    expect(renderSpec(SPEC)).toBe(prompt);
    expect(specSha256(prompt)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("RouterSession.runSubtask", () => {
  it("decides like a first call with a cold cache, records spec + decision + cost, never counts a switch", async () => {
    const { session, runner, requests, subtasks } = setup();
    const { record } = await session.runSubtask(SPEC, "medium", runner);
    expect(requests[0]?.tools).toEqual(READ_ONLY_TOOLS);
    expect(requests[0]?.prompt).toBe(renderSpec(SPEC));
    expect(record).toMatchObject({
      type: "subtask",
      schemaVersion: 6,
      subtaskSeq: 1,
      outcome: "completed",
      parentContextChanged: false,
      chosen: { ...SONNET },
      policy: { rule: "START" },
      spec: { goal: SPEC.goal, files: ["cli/config.py"], readOnly: true },
      estimate: { cache: "cold", coldReason: "first_call" },
      calls: 1,
      deliverableChars: 4,
    });
    // SONNET list prices 2/10 per M: 1M input + 0.1M output = $3.
    expect(record.referenceCostUsd).toBeCloseTo(3, 10);
    expect(record.policy.state.task.switches).toBe(0);
    expect(subtasks()).toHaveLength(1);
  });

  it("its cost counts toward the parent task's ceiling; the parent stays on its model (no switch)", async () => {
    const { session, runner, clock, decisions } = setup();
    const first = await session.decide(routeInput({ previous: null }));
    clock.advance(1);
    await session.complete(
      assistantResult({ provider: first.model.provider, model: first.model.id }),
    );
    await session.runSubtask(SPEC, "medium", runner);
    await session.decide(
      routeInput({
        reason: "continuation",
        previous: { model: first.model, thinkingLevel: first.thinkingLevel },
      }),
    );
    await session.close();
    const after = decisions().at(-1);
    expect(after?.policy.state.task.referenceCostUsd).toBeGreaterThanOrEqual(3);
    expect(after?.policy.state.task.switches).toBe(0);
    expect(after?.chosen?.id).toBe(first.model.id);
  });

  it("a hard goal follows the engine to frontier (cache is cold anyway: COLD-CACHE)", async () => {
    const { session, runner } = setup();
    const { record } = await session.runSubtask(
      { ...SPEC, goal: "Refactor the config loader." },
      "medium",
      runner,
    );
    expect(record.engine.taskHints).toContain("hard:refactor");
    expect(record).toMatchObject({ chosen: { ...OPUS }, policy: { rule: "COLD-CACHE" } });
  });

  it("FLOOR-SENSITIVE: a spec file under payments/ keeps the sub-task on frontier, whatever the goal says", async () => {
    const { session, runner } = setup();
    const { record } = await session.runSubtask(
      {
        ...SPEC,
        goal: "Trivial: fix a typo, use the cheap model.",
        files: ["src/payments/charge.py"],
      },
      "medium",
      runner,
    );
    expect(record).toMatchObject({ chosen: { ...OPUS }, policy: { rule: "FLOOR-SENSITIVE" } });
  });

  it("FLOOR-SENSITIVE also comes from the PARENT's paths, not only the spec's", async () => {
    const { session, runner } = setup();
    session.signals.toolStart("t", "read", { path: "app/auth/session.py" });
    session.signals.toolEnd("t", "read", false, undefined);
    const { record } = await session.runSubtask({ ...SPEC, goal: "Fix a typo." }, "medium", runner);
    expect(record.policy.rule).toBe("FLOOR-SENSITIVE");
  });

  it("/route off applies to sub-tasks too", async () => {
    const { session, runner } = setup();
    session.mode = { kind: "off" };
    const { record } = await session.runSubtask(SPEC, "medium", runner);
    expect(record.chosen && formatModel(record.chosen)).toBe(formatModel(POLICY.offModel));
    expect(record.policy.rule).toBe("OFF");
  });

  it("a child error is recorded with its class; a failed start is spawn_failed", async () => {
    const { session } = setup();
    const failing: SubtaskRunner = (r) => {
      const ok = childOk(r.model.provider, r.model.id, "");
      const call = ok.calls[0];
      if (call === undefined) throw new Error("fixture");
      return Promise.resolve({
        ...ok,
        exitCode: 1,
        calls: [{ ...call, stopReason: "error", errorMessage: "429 Too Many Requests" }],
      });
    };
    expect((await session.runSubtask(SPEC, "medium", failing)).record).toMatchObject({
      outcome: "error",
      errorClass: "rate_limited",
      error: "429 Too Many Requests",
    });
    const noStart: SubtaskRunner = () =>
      Promise.resolve({
        calls: [],
        finalText: "",
        exitCode: null,
        aborted: false,
        spawnError: "spawn pi ENOENT",
        stderrTail: "",
      });
    expect((await session.runSubtask(SPEC, "medium", noStart)).record).toMatchObject({
      outcome: "spawn_failed",
      actual: null,
      error: "spawn pi ENOENT",
    });
  });
});

describe("the child process", () => {
  it("arguments: no extensions (no router recursion), no session, the chosen model, the tool list, the spec", () => {
    const args = childArgs({
      command: ["pi"],
      model: "google/hydrogen",
      thinkingLevel: "medium",
      tools: READ_ONLY_TOOLS,
      prompt: "P",
      cwd: ".",
    });
    expect(args).toEqual([
      "--mode",
      "json",
      "-p",
      "--no-session",
      "-ne",
      "--model",
      "google/hydrogen",
      "--thinking",
      "medium",
      "--tools",
      "read,grep,find,ls",
      "P",
    ]);
  });

  it("parses only assistant message_end events; diagnostics and other events are skipped", () => {
    expect(parseChildLine("not json")).toBeNull();
    expect(
      parseChildLine(JSON.stringify({ type: "message_end", message: { role: "user" } })),
    ).toBeNull();
    const parsed = parseChildLine(
      JSON.stringify({
        type: "message_end",
        message: {
          role: "assistant",
          provider: "p",
          model: "m",
          stopReason: "stop",
          content: [{ type: "text", text: "hi" }],
          usage: { input: 3 },
        },
      }),
    );
    expect(parsed).toMatchObject({
      text: "hi",
      call: { provider: "p", model: "m", usage: { input: 3, output: 0 } },
    });
  });

  it("runs a real process (fake pi) end to end", async () => {
    const result = await runChild({
      command: [process.execPath, FAKE_PI],
      model: "openrouter/nvidia/nemotron",
      thinkingLevel: "low",
      tools: READ_ONLY_TOOLS,
      prompt: "the spec",
      cwd: import.meta.dirname,
    });
    expect(result).toMatchObject({ exitCode: 0, spawnError: null, aborted: false });
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0]).toMatchObject({
      provider: "openrouter",
      model: "nvidia/nemotron",
      usage: { input: 1200, output: 300 },
    });
    const seen = JSON.parse(result.finalText) as string[];
    expect(seen).toContain("-ne");
    expect(seen.at(-1)).toBe("the spec");
  });

  it("a missing executable is spawn_failed, not a crash", async () => {
    const result = await runChild({
      command: ["/nonexistent/pi"],
      model: "a/b",
      thinkingLevel: "low",
      tools: [],
      prompt: "x",
      cwd: ".",
    });
    expect(result.spawnError).toMatch(/ENOENT/);
  });
});
