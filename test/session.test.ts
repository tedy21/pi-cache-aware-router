import { describe, expect, it } from "vitest";
import { outcomeOf, RouterSession } from "../src/session";
import { MissingDefaultModelError } from "../src/skeleton";
import type { DecisionRecord } from "../src/trace/schema";
import type { ModelRef } from "../src/types";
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
