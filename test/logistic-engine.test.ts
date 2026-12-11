import { describe, expect, it } from "vitest";
import type { EngineInput } from "../src/engines/engine";
import { createEngine } from "../src/engines/index";
import type { LogisticWeights } from "../src/engines/logistic";
import {
  features,
  LOGISTIC_FEATURES,
  LogisticEngine,
  loadWeights,
  parseWeights,
  probability,
  WeightsError,
} from "../src/engines/logistic";
import { examplesFromRecords, fit, MIN_EXAMPLES, trainWeights } from "../src/engines/train";
import type { TurnSummary } from "../src/policy/decide";
import type { RouteRequestInput } from "../src/session";
import { RouterSession } from "../src/session";
import type { DecisionRecord } from "../src/trace/schema";
import { assistantResult, FakeClock, MemorySink, routeInput, testPolicy } from "./fixtures";

const PRIOR = loadWeights();
const TIERS = { names: ["economy", "frontier"], start: "economy" };
const ENGINE = new LogisticEngine(TIERS, PRIOR);
const CLEAN: TurnSummary = { testsFailed: false, editedRegions: [], clean: true };
const FAILING: TurnSummary = { testsFailed: true, editedRegions: [], clean: false };

function input(overrides: Partial<EngineInput> = {}): EngineInput {
  return {
    reason: "user",
    requestedThinkingLevel: "medium",
    currentTier: "economy",
    contextTokens: 20_000,
    signals: { failedCommandsInARow: 0, turns: [] },
    cacheCold: null,
    taskHints: [],
    ...overrides,
  };
}

describe("features", () => {
  it("scales every feature into [0, 1], in LOGISTIC_FEATURES order", () => {
    const x = features(
      input({
        contextTokens: 999_999,
        signals: {
          failedCommandsInARow: 9,
          turns: [
            { testsFailed: false, editedRegions: ["a:1"], clean: true },
            { testsFailed: true, editedRegions: ["a:1"], clean: false },
            CLEAN,
          ],
        },
        taskHints: ["hard:refactor", "easy:typo"],
      }),
    );
    expect(x).toHaveLength(LOGISTIC_FEATURES.length);
    expect(x).toEqual([1, 1 / 3, 1, 0.1, 3 / 20, 1, 1, 1]);
  });

  it("unknown context counts as 0", () => {
    expect(features(input({ contextTokens: null }))[5]).toBe(0);
  });
});

describe("weights file", () => {
  it("the shipped weights are a labelled prior, not trained", () => {
    expect(PRIOR.status).toBe("prior");
    expect(PRIOR.trainedOn).toBeNull();
    expect(PRIOR.note).toMatch(/^PRIOR, NOT TRAINED/);
  });

  it("the note's numbers are what the prior computes (20k-token context)", () => {
    const p = (o: Partial<EngineInput>) =>
      Math.round(probability(PRIOR, features(input(o))) * 100) / 100;
    expect(p({})).toBe(0.39);
    expect(p({ signals: { failedCommandsInARow: 1, turns: [] } })).toBe(0.64);
    expect(p({ signals: { failedCommandsInARow: 0, turns: [CLEAN, FAILING, FAILING] } })).toBe(
      0.83,
    );
    expect(p({ taskHints: ["hard:refactor"] })).toBe(0.74);
    expect(p({ taskHints: ["easy:typo"] })).toBe(0.19);
  });

  it.each<[string, (w: Record<string, unknown>) => void, RegExp]>([
    [
      "features out of order",
      (w) => (w["features"] = [...LOGISTIC_FEATURES].reverse()),
      /features/,
    ],
    ["a weight missing", (w) => (w["weights"] = [1, 2]), /weights/],
    ["a NaN bias", (w) => (w["bias"] = Number.NaN), /bias/],
    ["down above up", (w) => (w["thresholds"] = { up: 0.3, down: 0.6 }), /thresholds/],
    ["trained without provenance", (w) => (w["status"] = "trained"), /trainedOn/],
  ])("rejects %s", (_name, mutate, message) => {
    const w = structuredClone(PRIOR) as unknown as Record<string, unknown>;
    mutate(w);
    expect(() => parseWeights(w)).toThrow(WeightsError);
    expect(() => parseWeights(w)).toThrow(message);
  });
});

describe("LogisticEngine advice", () => {
  it("no signal: stays on the current tier", () => {
    expect(ENGINE.recommend(input({ currentTier: "frontier" }))).toMatchObject({
      tier: "frontier",
      rule: "LOGISTIC",
    });
  });

  it("p >= up: one tier up, effort high, confidence p; why names the features", () => {
    const a = ENGINE.recommend(input({ signals: { failedCommandsInARow: 2, turns: [] } }));
    expect(a).toMatchObject({ tier: "frontier", thinkingLevel: "high" });
    expect(a.confidence).toBeGreaterThanOrEqual(0.6);
    expect(a.why).toMatch(/^p\(trouble\)=0\.\d\d \[prior; failedCommands \+2\.00/);
  });

  it("p <= down: one tier down with confidence 1 - p", () => {
    const a = ENGINE.recommend(
      input({
        currentTier: "frontier",
        signals: { failedCommandsInARow: 0, turns: Array<TurnSummary>(6).fill(CLEAN) },
      }),
    );
    expect(a.tier).toBe("economy");
    expect(a.confidence).toBeGreaterThanOrEqual(0.75);
  });

  it("guard: no step-down while a failure is live, whatever the weights say", () => {
    const eager: LogisticWeights = { ...PRIOR, bias: -20 }; // p ≈ 0 everywhere
    const a = new LogisticEngine(TIERS, eager).recommend(
      input({ currentTier: "frontier", signals: { failedCommandsInARow: 1, turns: [] } }),
    );
    expect(a.tier).toBe("frontier");
    expect(a.why).toContain("guard");
  });

  it("createEngine builds it from `engine: logistic`", () => {
    expect(createEngine({ ...testPolicy(), engine: "logistic" }).name).toBe("logistic");
  });
});

describe("training", () => {
  it("fit learns the sign of a clear pattern and is deterministic", () => {
    const zero = new Array<number>(LOGISTIC_FEATURES.length).fill(0);
    const ex = (failed: number, y: 0 | 1) => ({ x: zero.map((v, i) => (i === 0 ? failed : v)), y });
    const examples = [
      ...Array.from({ length: 30 }, () => ex(1, 1)),
      ...Array.from({ length: 30 }, () => ex(0, 0)),
    ];
    const a = fit(examples);
    expect(a.weights[0]).toBeGreaterThan(2);
    expect(a.bias).toBeLessThan(0);
    expect(fit(examples)).toEqual(a);
  });

  it("refuses to replace the prior on too little evidence", () => {
    const zero = new Array<number>(LOGISTIC_FEATURES.length).fill(0);
    expect(() =>
      trainWeights({
        examples: [{ x: zero, y: 1 }],
        previous: PRIOR,
        traceFiles: 1,
        horizonTurns: 2,
        date: "2026-12-11",
      }),
    ).toThrow(/Not enough evidence/);
  });

  it("trained weights carry provenance, keep the thresholds, and parse", () => {
    const zero = new Array<number>(LOGISTIC_FEATURES.length).fill(0);
    const examples = Array.from({ length: MIN_EXAMPLES }, (_, i) => ({
      x: zero.map((v, j) => (j === 0 ? i % 2 : v)),
      y: (i % 2) as 0 | 1,
    }));
    const w = trainWeights({
      examples,
      previous: PRIOR,
      traceFiles: 3,
      horizonTurns: 2,
      date: "2026-12-12",
    });
    expect(parseWeights(w)).toMatchObject({
      status: "trained",
      version: PRIOR.version + 1,
      thresholds: PRIOR.thresholds,
      trainedOn: { examples: MIN_EXAMPLES, positives: MIN_EXAMPLES / 2, traceFiles: 3 },
    });
  });

  it("examplesFromRecords: one example per turn state, labelled by the next 2 turns", async () => {
    const sink = new MemorySink();
    const clock = new FakeClock();
    const policy = testPolicy();
    const session = new RouterSession("s", {
      sink,
      now: clock.now,
      policy,
      engine: createEngine(policy),
    });
    let previous: RouteRequestInput["previous"] = null;
    async function call() {
      const d = await session.decide(routeInput({ previous }));
      await session.complete(assistantResult({ provider: d.model.provider, model: d.model.id }));
      previous = { model: d.model, thinkingLevel: d.thinkingLevel };
    }
    function turn(failed: boolean) {
      session.signals.toolStart("t", "bash", { command: "make" });
      session.signals.toolEnd("t", "bash", failed, undefined);
      session.turnEnd();
    }
    // turnsTotal 0: two calls (one example); then turns 1 clean, 2 clean, 3 failed, 4 clean.
    await call();
    await call();
    for (const failed of [false, false, true, false]) {
      turn(failed);
      await call();
    }
    const records = sink.records.filter((r): r is DecisionRecord => r.type === "decision");
    const examples = examplesFromRecords(records, 2);
    // States 0..2 have 2 future turns seen (3..4 do not). Futures: {1,2} clean, {2,3} fail, {3,4} fail.
    expect(examples.map((e) => e.y)).toEqual([0, 1, 1]);
  });
});
