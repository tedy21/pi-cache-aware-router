import { describe, expect, it } from "vitest";
import { outcomeOf, RouterSession } from "../src/session";
import { MissingDefaultModelError } from "../src/skeleton";
import type { DecisionRecord } from "../src/trace/schema";
import type { CallPrice } from "../src/cost/estimator";
import type { ModelRef } from "../src/types";
import { formatModel } from "../src/types";
import { assistantResult, FakeClock, MemorySink, OPUS, SONNET, routeInput } from "./fixtures";

function setup(defaultModel: ModelRef | null = OPUS) {
  const sink = new MemorySink();
  const clock = new FakeClock();
  const session = new RouterSession("sess-1", { sink, now: clock.now, defaultModel });
  const decisions = () => sink.records.filter((r): r is DecisionRecord => r.type === "decision");
  return { sink, clock, session, decisions };
}

describe("RouterSession", () => {
  it("writes exactly one record per decision, joined with the usage the provider reported", async () => {
    const { session, clock, decisions } = setup();
    await session.decide(routeInput());
    clock.advance(2);
    await session.complete(assistantResult());

    expect(decisions()).toHaveLength(1);
    const r = decisions()[0];
    expect(r?.seq).toBe(1);
    expect(r?.chosen).toEqual({ ...OPUS, thinkingLevel: "medium" });
    expect(r?.policy.rule).toBe("START-DEFAULT");
    expect(r?.outcome).toBe("completed");
    expect(r?.dispatched).toEqual({
      provider: OPUS.provider,
      model: OPUS.id,
      thinkingLevel: "medium",
    });
    expect(r?.requestDurationMs).toBe(2000);
    expect(r?.switched).toBe(false);
  });

  it("keeps reasoning as a labelled subset of output and never adds it (SOURCES M21)", async () => {
    const { session, decisions } = setup();
    await session.decide(routeInput());
    await session.complete(assistantResult());
    const actual = decisions()[0]?.actual;
    expect(actual?.output).toBe(500);
    expect(actual?.reasoningSubsetOfOutput).toBe(200);
    expect(actual?.uncachedInput).toBe(300);
    expect(actual?.cacheRead).toBe(60_000);
    expect(actual?.piCatalogCostUsd.total).toBe(0.0232);
  });

  it("measures time since the previous request START, the basis of cache warmth (SOURCES M3)", async () => {
    const { session, clock, decisions } = setup();
    await session.decide(routeInput());
    clock.advance(30); // a long response...
    await session.complete(assistantResult());
    clock.advance(10);
    await session.decide(routeInput({ previous: { model: OPUS, thinkingLevel: "medium" } }));
    await session.complete(assistantResult());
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

  it("records route_failed before throwing when there is no default model", async () => {
    const { session, decisions } = setup(null);
    await expect(session.decide(routeInput())).rejects.toThrow(MissingDefaultModelError);
    expect(decisions()[0]?.outcome).toBe("route_failed");
    expect(decisions()[0]?.chosen).toBeNull();
    expect(decisions()[0]?.error).toMatch(/start\.tier in policy\/policy\.yaml/);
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

  it("stays on a previous model that differs from the default: no switch, nothing lost", async () => {
    const { session, decisions } = setup();
    await session.decide(routeInput({ previous: { model: SONNET, thinkingLevel: "medium" } }));
    await session.complete(assistantResult({ model: SONNET.id }));
    expect(decisions()[0]?.switched).toBe(false);
    expect(decisions()[0]?.loses).toEqual([]);
  });

  it("writes the plugin_loaded proof record", async () => {
    const { session, sink } = setup();
    await session.pluginLoaded({
      routerVersion: "0.0.1",
      piVersion: "1.8.0",
      engine: "skeleton-stay",
      defaultModel: OPUS,
      policy: { version: "1.0.0", pricesVersion: "2026-12-09", sha256: "a".repeat(64) },
    });
    expect(sink.records[0]).toMatchObject({
      type: "plugin_loaded",
      schemaVersion: 2,
      sessionId: "sess-1",
      piVersion: "1.8.0",
      policy: { version: "1.0.0" },
    });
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

describe("RouterSession: stay-versus-switch estimate in every decision record (R3)", () => {
  const PRICES: Record<string, CallPrice> = {
    [formatModel(OPUS)]: {
      model: OPUS,
      input: 4,
      output: 20,
      cache_read: 0.2,
      cache_write: 5,
      cache_ttl_seconds: 300,
    },
    [formatModel(SONNET)]: {
      model: SONNET,
      input: 2,
      output: 10,
      cache_read: 0.1,
      cache_write: 2.5,
      cache_ttl_seconds: 300,
    },
  };

  function priced() {
    const sink = new MemorySink();
    const clock = new FakeClock();
    const session = new RouterSession("sess-1", {
      sink,
      now: clock.now,
      defaultModel: OPUS,
      prices: { allowed: [OPUS, SONNET], lookup: (model) => PRICES[formatModel(model)] },
    });
    const estimates = () =>
      sink.records.filter((r): r is DecisionRecord => r.type === "decision").map((r) => r.estimate);
    /** One routed call that completes with assistantResult(): 60,300 input tokens, 500 output. */
    async function call(input = routeInput(), seconds = 10) {
      await session.decide(input);
      clock.advance(seconds);
      await session.complete(assistantResult());
    }
    return { session, clock, estimates, call };
  }

  it("is null without prices (nothing to estimate from)", async () => {
    const { session, decisions } = setup();
    await session.decide(routeInput());
    await session.close();
    expect(decisions()[0]?.estimate).toBeNull();
  });

  it("first call: cold, prefix 0, the whole context is new input", async () => {
    const { estimates, call } = priced();
    await call();
    const e = estimates()[0];
    expect(e?.current).toEqual(OPUS);
    expect(e?.shape).toEqual({ prefixTokens: 0, newInputTokens: 1200, expectedOutputTokens: 0 });
    expect(e?.shapeSource.prefixTokens).toBe("first_call");
    expect(e?.stay.coldReason).toBe("first_call");
    expect(e?.switches.map((s) => s.switchTo.model)).toEqual([SONNET]);
  });

  it("next call within the cache lifetime: warm stay on the previous call's input", async () => {
    const { estimates, call } = priced();
    await call();
    await call(routeInput({ contextTokens: 61_500 }));
    const e = estimates()[1];
    expect(e?.shape).toEqual({
      prefixTokens: 60_300,
      newInputTokens: 1_200,
      expectedOutputTokens: 500,
    });
    expect(e?.stay.cache).toBe("warm");
    expect(e?.switches[0]?.switchTo.coldReason).toBe("model_changed");
    expect(e?.switches[0]?.extraNowUsd).toBeGreaterThan(0);
  });

  it("counts unknown context growth as zero, and says so", async () => {
    const { estimates, call } = priced();
    await call();
    await call(routeInput({ contextTokens: null }));
    expect(estimates()[1]?.shape.newInputTokens).toBe(0);
    expect(estimates()[1]?.shapeSource.newInputTokens).toBe("unknown_counted_as_zero");
  });

  it("idle past the lifetime (from the previous request's start): cold stay", async () => {
    const { clock, estimates, call } = priced();
    await call(routeInput(), 10);
    clock.advance(290); // 300 s after the first request started
    await call(routeInput({ contextTokens: 61_500 }));
    expect(estimates()[1]?.stay.coldReason).toBe("idle_past_ttl");
  });

  it("a compaction makes only the next call cold", async () => {
    const { session, estimates, call } = priced();
    await call();
    session.noteCompaction();
    await call(routeInput({ contextTokens: 61_500 }));
    await call(routeInput({ contextTokens: 62_000 }));
    expect(estimates()[1]?.stay.coldReason).toBe("compacted");
    expect(estimates()[2]?.stay.cache).toBe("warm");
  });

  it("an effort change is priced as a possible cache break", async () => {
    const { estimates, call } = priced();
    await call();
    await call(routeInput({ contextTokens: 61_500, requestedThinkingLevel: "high" }));
    expect(estimates()[1]?.stay.coldReason).toBe("effort_changed");
  });

  it("a failed call does not count as a warm prefix", async () => {
    const { session, estimates, call } = priced();
    await session.decide(routeInput());
    await session.complete(assistantResult({ stopReason: "error" }));
    await call(routeInput({ contextTokens: 61_500 }));
    expect(estimates()[1]?.shapeSource.prefixTokens).toBe("first_call");
  });
});

describe("RouterSession: run signals in the decision record (R8 engine inputs)", () => {
  it("records the signals collected from tool events before the request", async () => {
    const { session, decisions } = setup();
    session.signals.toolStart("t1", "read", { path: "auth/token.py" });
    session.signals.toolEnd("t1", "read", false, undefined);
    session.signals.toolStart("t2", "bash", { command: "pytest -q" });
    session.signals.toolEnd("t2", "bash", true, undefined);
    session.signals.turnEnd();
    await session.decide(routeInput());
    await session.close();
    expect(decisions()[0]?.engine.inputs.signals).toEqual({
      // "pytest/" comes from the shell command's words (over-match on the safe side).
      pathsTouched: ["auth/token.py", "pytest/"],
      failedCommandsInARow: 1,
      turns: [{ testsFailed: true, editedRegions: [], clean: false }],
    });
  });
});
