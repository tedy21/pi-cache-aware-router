import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createEngine } from "../src/engines/index";
import { renderReceipt, writeReceipt } from "../src/receipt";
import type { RouteRequestInput } from "../src/session";
import { RouterSession } from "../src/session";
import {
  describeModeChange,
  explainDecisions,
  parseRouteArgs,
  ROUTE_USAGE,
} from "../src/ui/route-command";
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

function setup() {
  const sink = new MemorySink();
  const clock = new FakeClock();
  const session = new RouterSession("task-1", {
    sink,
    now: clock.now,
    policy: POLICY,
    engine: createEngine(POLICY),
  });
  let previous: RouteRequestInput["previous"] = null;
  async function call(overrides: Partial<RouteRequestInput> = {}) {
    const d = await session.decide(routeInput({ previous, ...overrides }));
    clock.advance(5);
    await session.complete(assistantResult({ provider: d.model.provider, model: d.model.id }));
    previous = { model: d.model, thinkingLevel: d.thinkingLevel };
    return d;
  }
  return { session, call };
}

describe("parseRouteArgs", () => {
  it.each([
    ["", { kind: "status" }],
    ["  status ", { kind: "status" }],
    ["off", { kind: "set", mode: { kind: "off" } }],
    ["OFF", { kind: "set", mode: { kind: "off" } }],
    ["on", { kind: "set", mode: { kind: "auto" } }],
    ["auto", { kind: "set", mode: { kind: "auto" } }],
    ["receipt", { kind: "receipt" }],
    ["help", { kind: "help" }],
    [`pin ${formatModel(SONNET)}`, { kind: "set", mode: { kind: "pin", model: SONNET } }],
  ])("%j", (args, expected) => {
    expect(parseRouteArgs(args, POLICY)).toEqual(expected);
  });

  it("refuses to pin a model the policy does not allow, and lists the allowed ones", () => {
    const c = parseRouteArgs("pin openai/gpt-9", POLICY);
    expect(c.kind).toBe("error");
    if (c.kind === "error") {
      expect(c.message).toContain("openai/gpt-9 is not an allowed model");
      expect(c.message).toContain(`${formatModel(OPUS)} (frontier)`);
    }
  });

  it.each(["pin", "pin nonsense", "pin a/b c/d", "off now", "sideways"])(
    "rejects %j with a message",
    (args) => {
      expect(parseRouteArgs(args, POLICY).kind).toBe("error");
    },
  );

  it("unknown verbs get the usage line", () => {
    const c = parseRouteArgs("sideways", POLICY);
    expect(c.kind === "error" && c.message.endsWith(ROUTE_USAGE)).toBe(true);
  });
});

describe("/route off | pin | on through the session", () => {
  it("off: the next call goes to the off model (configuration A), even mid-turn", async () => {
    const { session, call } = setup();
    await call();
    session.mode = { kind: "off" };
    expect(await call({ reason: "continuation" })).toMatchObject({ model: OPUS, rule: "OFF" });
    expect(session.records.at(-1)?.policy.mode).toEqual({ kind: "off" });
    expect(describeModeChange({ kind: "off" }, POLICY)).toContain(formatModel(OPUS));
  });

  it("pin: the pinned model; on: back to the rules", async () => {
    const { session, call } = setup();
    await call({ taskHints: ["hard:refactor"] }); // starts on OPUS
    session.mode = { kind: "pin", model: SONNET };
    expect(await call()).toMatchObject({ model: SONNET, rule: "PIN" });
    session.mode = { kind: "auto" };
    expect((await call()).rule).not.toBe("PIN");
  });

  it("a pin below the floor loses to FLOOR-SENSITIVE, and /route says so", async () => {
    const { session, call } = setup();
    await call();
    session.signals.toolStart("t", "edit", { path: "auth/login.py" });
    session.signals.toolEnd("t", "edit", false, { firstChangedLine: 3 });
    session.mode = { kind: "pin", model: SONNET };
    expect(await call()).toMatchObject({ model: OPUS, rule: "FLOOR-SENSITIVE" });
    const text = explainDecisions(session.records, session.mode, POLICY);
    expect(text).toContain(`Routing pinned to ${formatModel(SONNET)}`);
    expect(text).toContain("FLOOR-SENSITIVE");
    expect(text).toContain("the floor wins over PIN");
  });
});

describe("explainDecisions", () => {
  it("says when nothing has been routed yet", () => {
    expect(explainDecisions([], { kind: "auto" }, POLICY)).toContain("No routed calls yet");
  });

  it("names model, rule, why, engine advice and switches, latest 5 only", async () => {
    const { session, call } = setup();
    for (let i = 0; i < 6; i++) await call();
    session.mode = { kind: "off" };
    await call();
    const text = explainDecisions(session.records, session.mode, POLICY);
    expect(text).toContain("Routing off");
    expect(text).toContain("7 calls, 1 switches");
    expect(text).not.toContain("#2 ");
    expect(text).toContain("#3 on anthropic/claude-sonnet-5-5 (medium) by STAY-DEFAULT");
    expect(text).toContain("#7 SWITCH to anthropic/claude-opus-5-5");
    expect(text).toContain("by OFF");
    expect(text).toContain("[engine advised economy, E-NO-EVIDENCE, confidence 0.5]");
  });
});

describe("receipt", () => {
  it("model mix, cache hit rate, actual vs reference cost, and the pinned-A ESTIMATE", async () => {
    const { session, call } = setup();
    await call();
    await call();
    session.mode = { kind: "off" };
    await call();
    const r = session.receipt();

    expect(r.calls).toMatchObject({ decisions: 3, completed: 3, error: 0, routeFailed: 0 });
    expect(r.switches).toBe(1);
    expect(r.rules).toEqual({ START: 1, "STAY-DEFAULT": 1, OFF: 1 });
    expect(r.modeAtEnd).toEqual({ kind: "off" });
    // Each call: 300 uncached + 60,000 read + 0 write in, 500 out (fixtures.assistantResult).
    const sonnet = r.models.find((m) => m.model === formatModel(SONNET));
    const opus = r.models.find((m) => m.model === formatModel(OPUS));
    expect(sonnet).toMatchObject({ tier: "economy", calls: 2 });
    expect(sonnet?.cacheHitRate).toBeCloseTo(60_000 / 60_300, 10);
    // SONNET: (300x2 + 60,000x0.1 + 500x10)/1M = 0.0116 per call; OPUS: (300x4 + 60,000x0.2 + 500x20)/1M = 0.0232
    expect(sonnet?.referenceCostUsd).toBeCloseTo(0.0232, 10);
    expect(opus?.referenceCostUsd).toBeCloseTo(0.0232, 10);
    expect(r.totals.referenceCostUsd).toBeCloseTo(0.0464, 10);
    expect(r.totals.actualCostUsd).toBeCloseTo(3 * 0.0232, 10); // Pi catalog cost from the fixture
    expect(r.pinnedAEstimate).toMatchObject({ label: "estimate", model: formatModel(OPUS) });
    expect(r.pinnedAEstimate.referenceCostUsd).toBeCloseTo(3 * 0.0232, 10);

    const text = renderReceipt(r);
    expect(text).toContain("Pinned-A ESTIMATE (anthropic/claude-opus-5-5): $0.0696");
    expect(text).toContain("Not a measurement");
    expect(text).toContain("reference $0.0464");
  });

  it("an empty task renders without numbers it does not have", () => {
    const { session } = setup();
    const r = session.receipt();
    expect(r.totals.cacheHitRate).toBeNull();
    expect(renderReceipt(r)).toContain("(no call reported usage yet)");
  });

  it("writes <session>.receipt.json and .receipt.txt", async () => {
    const dir = await mkdtemp(join(tmpdir(), "router-receipt-"));
    try {
      const { session, call } = setup();
      await call();
      const path = await writeReceipt(join(dir, "nested"), session.receipt());
      expect(path).toBe(join(dir, "nested", "task-1.receipt.json"));
      const json = JSON.parse(await readFile(path, "utf8")) as { type: string; sessionId: string };
      expect(json).toMatchObject({ type: "receipt", sessionId: "task-1" });
      const txt = await readFile(join(dir, "nested", "task-1.receipt.txt"), "utf8");
      expect(txt).toContain("Pinned-A ESTIMATE");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
