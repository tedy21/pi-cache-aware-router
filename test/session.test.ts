import { describe, expect, it } from "vitest";
import type { Engine } from "../src/engines/engine";
import { createEngine } from "../src/engines/index";
import { NoAllowedModelError } from "../src/policy/decide";
import type { PolicyDecision } from "../src/policy/decide";
import type { AssistantResult, RouteRequestInput } from "../src/session";
import { outcomeOf, RouterSession } from "../src/session";
import type { DecisionRecord } from "../src/trace/schema";
import type { ModelRef } from "../src/types";
import { formatModel } from "../src/types";
import {
  assistantResult,
  FakeClock,
  MemorySink,
  OPUS,
  SONNET,
  routeInput,
  testPolicy,
} from "./fixtures";

const POLICY = testPolicy();

/**
 * A session on the test policy (economy = SONNET start, frontier = OPUS). `call` routes one request
 * and answers it with the chosen model, and remembers it as the next call's `previous`, as Pi does.
 */
function setup(engine: Engine = createEngine(POLICY)) {
  const sink = new MemorySink();
  const clock = new FakeClock();
  const session = new RouterSession("sess-1", { sink, now: clock.now, policy: POLICY, engine });
  const decisions = () => sink.records.filter((r): r is DecisionRecord => r.type === "decision");
  let previous: RouteRequestInput["previous"] = null;

  async function call(
    overrides: Partial<RouteRequestInput> = {},
    seconds = 10,
    result: Partial<AssistantResult> = {},
  ): Promise<PolicyDecision> {
    const d = await session.decide(routeInput({ previous, ...overrides }));
    clock.advance(seconds);
    await session.complete(
      assistantResult({ provider: d.model.provider, model: d.model.id, ...result }),
    );
    if ((result.stopReason ?? "stop") !== "error") {
      previous = { model: d.model, thinkingLevel: d.thinkingLevel };
    }
    return d;
  }
  /** A finished turn with a bash command; failed = non-zero exit. */
  function bashTurn(failed: boolean, command = "make build") {
    session.signals.toolStart("t", "bash", { command });
    session.signals.toolEnd("t", "bash", failed, undefined);
    session.turnEnd();
  }
  const last = () => decisions().at(-1);
  return { sink, clock, session, decisions, call, bashTurn, last };
}

describe("RouterSession: records", () => {
  it("writes exactly one record per decision, joined with the usage the provider reported", async () => {
    const { call, decisions } = setup();
    await call({}, 2);
    expect(decisions()).toHaveLength(1);
    const r = decisions()[0];
    expect(r).toMatchObject({
      seq: 1,
      schemaVersion: 6,
      chosen: { ...SONNET, thinkingLevel: "medium" },
      outcome: "completed",
      dispatched: { provider: SONNET.provider, model: SONNET.id, thinkingLevel: "medium" },
      requestDurationMs: 2000,
      switched: false,
    });
    expect(r?.policy).toMatchObject({ rule: "START", blockedBy: [], mode: { kind: "auto" } });
    expect(r?.engine).toMatchObject({ name: "rules", error: null });
    expect(r?.engine.output?.rule).toBe("E-NO-EVIDENCE");
  });

  it("keeps reasoning as a labelled subset of output and never adds it (SOURCES M21)", async () => {
    const { call, decisions } = setup();
    await call();
    const actual = decisions()[0]?.actual;
    expect(actual?.output).toBe(500);
    expect(actual?.reasoningSubsetOfOutput).toBe(200);
    expect(actual?.uncachedInput).toBe(300);
    expect(actual?.cacheRead).toBe(60_000);
    expect(actual?.piCatalogCostUsd.total).toBe(0.0232);
  });

  it("measures time since the previous request START, the basis of cache warmth (SOURCES M3)", async () => {
    const { call, clock, decisions } = setup();
    await call({}, 30); // a long response...
    clock.advance(10);
    await call();
    expect(decisions()[1]?.engine.inputs.secondsSinceLastRequestStart).toBe(40);
  });

  it("writes a decision with no answer as no_response_observed instead of losing it", async () => {
    const { session, decisions } = setup();
    await session.decide(routeInput({ reason: "direct" })); // e.g. compaction summary
    await session.decide(routeInput());
    await session.close();
    expect(decisions().map((r) => r.outcome)).toEqual([
      "no_response_observed",
      "no_response_observed",
    ]);
    expect(decisions().map((r) => r.seq)).toEqual([1, 2]);
  });

  it("records route_failed when the chosen model cannot be applied", async () => {
    const { session, decisions } = setup();
    await session.decide(routeInput());
    await session.routeFailed(new Error("not in catalog"));
    expect(decisions()[0]?.outcome).toBe("route_failed");
    expect(decisions()[0]?.error).toBe("Error: not in catalog");
  });

  it("ignores assistant messages it did not route", async () => {
    const { session, sink } = setup();
    await session.complete(assistantResult());
    expect(sink.records).toHaveLength(0);
  });

  it("writes the plugin_loaded proof record with the engine and policy in use", async () => {
    const { session, sink } = setup();
    await session.pluginLoaded({ routerVersion: "0.0.1", piVersion: "1.8.0" });
    expect(sink.records[0]).toMatchObject({
      type: "plugin_loaded",
      schemaVersion: 6,
      sessionId: "sess-1",
      piVersion: "1.8.0",
      engine: "rules",
      defaultModel: SONNET,
      policy: { version: POLICY.version, sha256: POLICY.sha256 },
    });
  });

  it("records the signals collected from tool events before the request", async () => {
    const { session, decisions } = setup();
    session.signals.toolStart("t1", "read", { path: "auth/token.py" });
    session.signals.toolEnd("t1", "read", false, undefined);
    session.signals.toolStart("t2", "bash", { command: "pytest -q" });
    session.signals.toolEnd("t2", "bash", true, undefined);
    session.turnEnd();
    await session.decide(routeInput());
    await session.close();
    expect(decisions()[0]?.engine.inputs.signals).toEqual({
      // "pytest/" comes from the shell command's words (over-match on the safe side).
      pathsTouched: ["auth/token.py", "pytest/"],
      failedCommandsInARow: 1,
      turns: [{ testsFailed: true, editedRegions: [], clean: false }],
      turnsTotal: 1,
    });
  });
});

describe("RouterSession: engine advises, policy decides", () => {
  it("first call on a hard task: the engine's advice is followed (cache cold anyway)", async () => {
    const { call, last } = setup();
    const d = await call({ taskHints: ["hard:refactor"] });
    expect(d).toMatchObject({ model: OPUS, thinkingLevel: "high", rule: "COLD-CACHE" });
    expect(last()?.engine.output?.rule).toBe("E-HARD-TASK");
    expect(last()?.policy.state).toMatchObject({ currentTier: null, cacheCold: "first_call" });
  });

  it("START uses the policy's start effort, not Pi's requested level", async () => {
    const { call } = setup();
    const d = await call({ requestedThinkingLevel: "high" });
    // E-NO-EVIDENCE passes "high" through, but START is not advice-following: start.effort wins.
    expect(d).toMatchObject({ model: SONNET, rule: "START", thinkingLevel: POLICY.start.effort });
  });

  it("two failed commands step up (warm cache), then COOLDOWN holds the next change", async () => {
    const { call, bashTurn, last } = setup();
    await call();
    bashTurn(true);
    bashTurn(true);
    const up = await call();
    expect(up).toMatchObject({ model: OPUS, rule: "STEP-UP-FAILURES" });
    expect(last()).toMatchObject({ switched: true, loses: ["prompt_cache", "thinking_blocks"] });
    expect(last()?.policy.state.cacheCold).toBeNull();

    bashTurn(false); // one clean turn: 1 turn since the switch
    const held = await call({ taskHints: ["easy:typo"] });
    expect(held).toMatchObject({ model: OPUS, rule: "COOLDOWN" });
    expect(last()?.policy.state.task).toMatchObject({ switches: 1, turnsSinceLastSwitch: 1 });
  });

  it("a tool touching payments/ raises the floor mid-task, even mid-turn", async () => {
    const { call, session } = setup();
    await call();
    session.signals.toolStart("t", "read", { path: "src/payments/charge.py" });
    session.signals.toolEnd("t", "read", false, undefined);
    const d = await call({ reason: "continuation", taskHints: ["easy:trivial"] });
    expect(d).toMatchObject({ model: OPUS, rule: "FLOOR-SENSITIVE" });
  });

  it("mid-turn requests stay (STAY-CONTINUATION) even with failures", async () => {
    const { call, bashTurn } = setup();
    await call();
    bashTurn(true);
    bashTurn(true);
    expect(await call({ reason: "continuation" })).toMatchObject({
      model: SONNET,
      rule: "STAY-CONTINUATION",
    });
  });

  it("after a compaction the cache is cold, so easy-task advice moves down without a clean run", async () => {
    const { call, session, last } = setup();
    await call({ taskHints: ["hard:migration"] }); // starts on OPUS
    session.noteCompaction();
    const d = await call({ taskHints: ["easy:typo"] });
    expect(d).toMatchObject({ model: SONNET, rule: "COLD-CACHE" });
    expect(last()?.policy.state.cacheCold).toBe("compacted");
  });

  it("a thrown engine error is recorded and the policy decides without advice", async () => {
    const broken: Engine = {
      name: "broken",
      recommend: () => {
        throw new Error("boom");
      },
    };
    const { call, last } = setup(broken);
    expect(await call()).toMatchObject({ model: SONNET, rule: "START" });
    expect(last()?.engine).toMatchObject({ name: "broken", output: null, error: "Error: boom" });
  });

  it("adds each call's reference cost (prices.yaml) to the task total", async () => {
    const { call, last } = setup();
    await call();
    await call();
    // SONNET: (300 x 2 + 60,000 x 0.1 + 0 x 2.5 + 500 x 10) / 1M = $0.0116
    expect(last()?.policy.state.task.referenceCostUsd).toBeCloseTo(0.0116, 10);
  });

  it("503 errors: retry first, rest after 2 in a row; with no healthy model at its tier or above, it fails loudly", async () => {
    const { call, decisions, last } = setup();
    await call({ taskHints: ["hard:refactor"] }); // OPUS, the only frontier model
    await call({ reason: "retry" }, 1, {
      stopReason: "error",
      errorMessage: "503 Service Unavailable",
    });
    expect(last()).toMatchObject({ outcome: "error", errorClass: "overloaded" });
    await call({ reason: "retry" }, 1, {
      stopReason: "error",
      errorMessage: "503 Service Unavailable",
    });
    await expect(call({ reason: "retry" })).rejects.toThrow(NoAllowedModelError);
    expect(last()).toMatchObject({ outcome: "route_failed", chosen: null, errorClass: null });
    expect(last()?.policy.state.coolingDown).toEqual([formatModel(OPUS)]);
    expect(decisions()).toHaveLength(4);
  });

  it("a 429 rests the route after ONE error (the retry goes elsewhere, or fails loudly)", async () => {
    const { call, last } = setup();
    await call({ taskHints: ["hard:refactor"] }); // OPUS
    await call({ reason: "retry" }, 1, {
      stopReason: "error",
      errorMessage: "429 Too Many Requests",
    });
    expect(last()).toMatchObject({ outcome: "error", errorClass: "rate_limited" });
    await expect(call({ reason: "retry" })).rejects.toThrow(NoAllowedModelError);
  });

  it("a 413 on economy moves the retry UP to frontier at once", async () => {
    const { call } = setup();
    await call(); // SONNET (economy)
    await call({ reason: "retry" }, 1, {
      stopReason: "error",
      errorMessage: "413 Request Entity Too Large",
    });
    expect(await call({ reason: "retry" })).toMatchObject({ model: OPUS, rule: "FAILOVER" });
  });

  it("F18 regression: the FIRST call fails and retries come with previous = null; once economy rests, the retry moves up", async () => {
    // Container run 2026-12-12 (network off): Pi retried 3 times; every retry had no `previous`
    // (failed calls are skipped, F10), so the start branch kept picking the resting model.
    const { session, clock, last } = setup();
    const fail = async (reason: "user" | "retry") => {
      const d = await session.decide(routeInput({ reason, previous: null }));
      clock.advance(2);
      await session.complete(
        assistantResult({
          provider: d.model.provider,
          model: d.model.id,
          stopReason: "error",
          errorMessage: "Connection error.",
        }),
      );
      return d;
    };
    expect((await fail("user")).model).toEqual(SONNET);
    expect((await fail("retry")).model).toEqual(SONNET); // "other": 2 errors before resting
    expect(last()?.policy.state.coolingDown).toEqual([]);
    const third = await fail("retry");
    expect(third).toMatchObject({ model: OPUS, rule: "FAILOVER" });
    expect(third.why).toMatch(/resting after errors; moved up/);
    expect((await fail("retry")).model).toEqual(OPUS); // OPUS's 2nd error: now it rests too
    // Both tiers resting: fail loudly, never pick a resting model.
    await expect(session.decide(routeInput({ reason: "retry", previous: null }))).rejects.toThrow(
      NoAllowedModelError,
    );
  });

  it("an economy route cooling down fails over UP to frontier", async () => {
    const { call } = setup();
    await call();
    await call({ reason: "retry" }, 1, { stopReason: "error" });
    await call({ reason: "retry" }, 1, { stopReason: "error" });
    expect(await call({ reason: "retry" })).toMatchObject({ model: OPUS, rule: "FAILOVER" });
  });
});

describe("RouterSession: stay-versus-switch estimate in every decision record (R3)", () => {
  const estimates = (records: DecisionRecord[]) => records.map((r) => r.estimate);

  it("first call: cold, prefix 0, the whole context is new input", async () => {
    const { call, decisions } = setup();
    await call();
    const e = estimates(decisions())[0];
    expect(e?.current).toEqual(SONNET);
    expect(e?.shape).toEqual({ prefixTokens: 0, newInputTokens: 1200, expectedOutputTokens: 0 });
    expect(e?.shapeSource.prefixTokens).toBe("first_call");
    expect(e?.stay.coldReason).toBe("first_call");
    expect(e?.switches.map((s) => s.switchTo.model)).toEqual([OPUS]);
  });

  it("next call within the cache lifetime: warm stay on the previous call's input", async () => {
    const { call, decisions } = setup();
    await call();
    await call({ contextTokens: 61_500 });
    const e = estimates(decisions())[1];
    expect(e?.shape).toEqual({
      prefixTokens: 60_300,
      newInputTokens: 1_200,
      expectedOutputTokens: 500,
    });
    expect(e?.stay.cache).toBe("warm");
    expect(e?.switches[0]?.switchTo.coldReason).toBe("model_changed");
    expect(e?.switches[0]?.extraNowUsd).toBeGreaterThan(0);
  });

  it("first call with Pi's message estimate: the prefix size is followed and labelled (F8)", async () => {
    const { call, decisions } = setup();
    await call({ contextTokens: 33_000, contextTokensSource: "pi_estimate_tokens" });
    const e = estimates(decisions())[0];
    expect(e?.shape.newInputTokens).toBe(33_000);
    expect(e?.shapeSource.newInputTokens).toBe("estimated_context_minus_prefix");
    // SONNET cold first call: 33,000 x $2.50/M = $0.0825, not $0.
    expect(e?.stay.usd.total).toBeCloseTo(0.0825, 10);
  });

  it("counts unknown context growth as zero, and says so", async () => {
    const { call, decisions } = setup();
    await call();
    await call({ contextTokens: null });
    expect(estimates(decisions())[1]?.shape.newInputTokens).toBe(0);
    expect(estimates(decisions())[1]?.shapeSource.newInputTokens).toBe("unknown_counted_as_zero");
  });

  it("idle past the lifetime (from the previous request's start): cold stay", async () => {
    const { call, clock, decisions } = setup();
    await call({}, 10);
    clock.advance(290); // 300 s after the first request started
    await call({ contextTokens: 61_500 });
    expect(estimates(decisions())[1]?.stay.coldReason).toBe("idle_past_ttl");
    expect(decisions()[1]?.policy.state.cacheCold).toBe("idle_past_ttl");
  });

  it("a compaction makes only the next call cold", async () => {
    const { call, session, decisions } = setup();
    await call();
    session.noteCompaction();
    await call({ contextTokens: 61_500 });
    await call({ contextTokens: 62_000 });
    expect(estimates(decisions())[1]?.stay.coldReason).toBe("compacted");
    expect(estimates(decisions())[2]?.stay.cache).toBe("warm");
  });

  it("a change in Pi's requested effort does not make a stay cold: the router keeps the effort", async () => {
    const { call, decisions } = setup();
    await call();
    const d = await call({ contextTokens: 61_500, requestedThinkingLevel: "high" });
    expect(d.thinkingLevel).toBe("medium");
    expect(estimates(decisions())[1]?.stay.cache).toBe("warm");
    expect(decisions()[1]?.loses).toEqual([]);
  });

  it("a failed call does not count as a warm prefix", async () => {
    const { call, decisions } = setup();
    await call({}, 1, { stopReason: "error" });
    await call({ contextTokens: 61_500 });
    expect(estimates(decisions())[1]?.shapeSource.prefixTokens).toBe("first_call");
  });

  it("a previous model the policy does not allow: no estimate, and the policy restarts", async () => {
    const stranger: ModelRef = { provider: "x", id: "unknown" };
    const { call, decisions } = setup();
    const d = await call({ previous: { model: stranger, thinkingLevel: "medium" } });
    expect(decisions()[0]?.estimate).toBeNull();
    expect(decisions()[0]?.policy.state.cacheCold).toBe("model_changed");
    expect(d.model).toEqual(SONNET);
  });
});

describe("outcomeOf", () => {
  it.each([
    ["stop", "completed"],
    ["length", "completed"],
    ["toolUse", "completed"],
    ["error", "error"],
    ["aborted", "aborted"],
    ["pending", "incomplete"],
    ["deferred", "incomplete"],
  ] as const)("maps %s to %s", (stop, outcome) => {
    expect(outcomeOf(stop)).toBe(outcome);
  });
});
