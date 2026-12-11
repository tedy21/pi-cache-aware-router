/**
 * The contract every engine must keep (BRIEF R2: same suite on both engines). Trained weights must
 * pass it too: retraining that breaks a property here is caught before it ships.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Engine, EngineInput, EngineTiers } from "../src/engines/engine";
import { HINT_IDS } from "../src/engines/hints";
import { engineTiers } from "../src/engines/index";
import { LogisticEngine, loadWeights } from "../src/engines/logistic";
import { RulesEngine } from "../src/engines/rules";
import type { TurnSummary } from "../src/policy/decide";
import { loadPolicy } from "../src/policy/load";
import { THINKING_LEVELS } from "../src/types";

const TIERS = engineTiers(loadPolicy(join(import.meta.dirname, "..", "policy")));
const ENGINES: readonly (readonly [string, (tiers: EngineTiers) => Engine])[] = [
  ["rules", (tiers) => new RulesEngine(tiers)],
  ["logistic", (tiers) => new LogisticEngine(tiers, loadWeights())],
];

const CLEAN: TurnSummary = { testsFailed: false, editedRegions: [], clean: true };
const FAILING: TurnSummary = { testsFailed: true, editedRegions: ["a.py:1"], clean: false };

/** A grid of inputs: tiers × trouble × run length × hints × cache state. */
function grid(): EngineInput[] {
  const out: EngineInput[] = [];
  for (const currentTier of [null, ...TIERS.names])
    for (const failed of [0, 1, 3])
      for (const turns of [[], [FAILING, FAILING], Array<TurnSummary>(8).fill(CLEAN)])
        for (const taskHints of [[], ["hard:refactor"], ["easy:typo"], [...HINT_IDS]])
          for (const cacheCold of [null, "first_call", "compacted"] as const)
            out.push({
              reason: "user",
              requestedThinkingLevel: "medium",
              currentTier,
              contextTokens: currentTier === null ? null : 50_000,
              signals: { failedCommandsInARow: failed, turns },
              cacheCold,
              taskHints,
            });
  return out;
}

describe.each(ENGINES)("engine contract: %s", (name, make) => {
  const engine = make(TIERS);
  const inputs = grid();
  const rank = (tier: string) => TIERS.names.indexOf(tier);

  it("is named as in policy.yaml", () => {
    expect(engine.name).toBe(name);
  });

  it("advises a known tier, a Pi thinking level, a confidence in [0, 1] and a rule", () => {
    for (const i of inputs) {
      const a = engine.recommend(i);
      expect(TIERS.names).toContain(a.tier);
      expect(THINKING_LEVELS).toContain(a.thinkingLevel);
      expect(a.confidence).toBeGreaterThanOrEqual(0);
      expect(a.confidence).toBeLessThanOrEqual(1);
      expect(a.rule).not.toBe("");
      expect(a.why).not.toBe("");
    }
  });

  it("is pure: the same input gives the same advice", () => {
    for (const i of inputs) expect(engine.recommend(i)).toEqual(engine.recommend(i));
  });

  it("failures never push advice below the current tier", () => {
    for (const i of inputs.filter(
      (x) => x.currentTier !== null && x.signals.failedCommandsInARow > 0,
    )) {
      expect(rank(engine.recommend(i).tier)).toBeGreaterThanOrEqual(rank(i.currentTier ?? ""));
    }
  });

  it("a long clean run never pushes advice above the current tier", () => {
    for (const i of inputs.filter(
      (x) =>
        x.currentTier !== null &&
        x.signals.failedCommandsInARow === 0 &&
        x.signals.turns.length === 8,
    )) {
      expect(rank(engine.recommend(i).tier)).toBeLessThanOrEqual(rank(i.currentTier ?? ""));
    }
  });
});
