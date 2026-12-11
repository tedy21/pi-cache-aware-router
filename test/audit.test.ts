/**
 * Trace audit. Records come from the real RouterSession on the test policy; defects are then
 * injected into copies (synthetic, labelled as such) to prove each check fires.
 */
import { describe, expect, it } from "vitest";
import { createEngine } from "../src/engines/index";
import type { AssistantResult, RouteRequestInput } from "../src/session";
import { RouterSession } from "../src/session";
import { auditTraces, renderAudit } from "../src/trace/audit";
import type { DecisionRecord, TraceRecord } from "../src/trace/schema";
import { assistantResult, FakeClock, MemorySink, routeInput, testPolicy } from "./fixtures";

const POLICY = testPolicy();

async function session(): Promise<TraceRecord[]> {
  const sink = new MemorySink();
  const clock = new FakeClock();
  const s = new RouterSession("s1", {
    sink,
    now: clock.now,
    policy: POLICY,
    engine: createEngine(POLICY),
  });
  await s.pluginLoaded({ routerVersion: "t", piVersion: "1.8.0" });
  let previous: RouteRequestInput["previous"] = null;
  async function call(o: Partial<RouteRequestInput> = {}, r: Partial<AssistantResult> = {}) {
    const d = await s.decide(routeInput({ previous, ...o }));
    clock.advance(5);
    await s.complete(assistantResult({ provider: d.model.provider, model: d.model.id, ...r }));
    if (r.stopReason !== "error") previous = { model: d.model, thinkingLevel: d.thinkingLevel };
  }
  await call();
  await call({ contextTokens: 61_500 });
  return sink.records;
}

const decisionsOf = (records: TraceRecord[]) =>
  records.filter((r): r is DecisionRecord => r.type === "decision");

describe("auditTraces on clean records", () => {
  it("no errors; estimate vs reported usage per completed call", async () => {
    const report = auditTraces(await session(), POLICY);
    expect(report.errors).toEqual([]);
    expect(report).toMatchObject({
      sessions: 1,
      decisions: 2,
      switches: 0,
      outcomes: { completed: 2 },
    });
    // Call 2 stays warm on SONNET. Estimate: read 60,300 / cold 1,200 / out 500
    //   = (60,300 x 0.1 + 1,200 x 2.5 + 500 x 10) / 1M = $0.01403.
    // Reported: 300 uncached + 60,000 read + 0 write, 500 out
    //   = (300 x 2 + 60,000 x 0.1 + 500 x 10) / 1M = $0.0116  →  error (0.0116 - 0.01403) / 0.0116.
    const row = report.drift[1];
    expect(row).toMatchObject({
      option: "stay",
      estimated: { cacheRead: 60_300, coldInput: 1_200, output: 500 },
      actual: { cacheRead: 60_000, coldInput: 300, output: 500 },
    });
    expect(row?.estimated.usd).toBeCloseTo(0.01403, 10);
    expect(row?.actual.usd).toBeCloseTo(0.0116, 10);
    expect(row?.usdError).toBeCloseTo((0.0116 - 0.01403) / 0.0116, 10);
    expect(renderAudit(report)).toContain("Integrity errors: 0");
  });
});

describe("auditTraces finds injected defects (synthetic)", () => {
  it("a duplicated and a missing seq", async () => {
    const records = await session();
    const [first, second] = decisionsOf(records);
    if (first === undefined || second === undefined) throw new Error("fixture");
    const report = auditTraces([...records, first, { ...second, seq: 4 }], POLICY);
    expect(report.errors).toEqual(
      expect.arrayContaining([
        "s1: seq 1 recorded twice",
        "s1: seq 3 missing (a decision was lost)",
      ]),
    );
  });

  it("a completed call answered by another model is an error; a rejected route (F4) is a note", async () => {
    const records = await session();
    const [first, second] = decisionsOf(records);
    if (first === undefined || second === undefined) throw new Error("fixture");
    const wrong: DecisionRecord = {
      ...second,
      dispatched: { provider: "anthropic", model: "claude-opus-5-5", thinkingLevel: "medium" },
    };
    const rejected: DecisionRecord = {
      ...first,
      outcome: "error",
      dispatched: { provider: "copperline", model: "auto", thinkingLevel: null },
    };
    const report = auditTraces([rejected, wrong], POLICY);
    expect(report.errors.some((e) => e.includes("the route did not take effect"))).toBe(true);
    expect(report.notes.some((n) => n.includes("(F4)"))).toBe(true);
  });

  it("a trace written under another policy version", async () => {
    const records = await session();
    const changed = records.map((r) =>
      r.type === "plugin_loaded" ? { ...r, policy: { ...r.policy, sha256: "f".repeat(64) } } : r,
    );
    expect(auditTraces(changed, POLICY).errors[0]).toMatch(/re-run the audit with that policy/);
  });
});
