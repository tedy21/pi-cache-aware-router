/**
 * Engine E-A: hand-written rules over run signals and task hints. No LLM, no training, no I/O.
 *
 * Rules, first match wins. Run evidence comes before task text: what the agent is doing right now
 * says more than how the task was described.
 *
 *   E-TROUBLE      a failed command, a failing test in the last 3 turns, or one region edited in
 *                  2 of the last 6 turns: one tier UP, effort high.
 *   E-CLEAN-RUN    the last 4+ turns were clean: one tier DOWN (or stay on the lowest), confidence
 *                  rising with the run, lowered when the task looks hard.
 *   E-HARD-TASK    a hard-task hint (refactor, concurrency, migration, ...): TOP tier, effort high.
 *   E-EASY-TASK    an easy-task hint and no hard one (typo, rename, docs, ...): LOWEST tier, effort low.
 *   E-NO-EVIDENCE  nothing above: the current tier (the start tier on the first call).
 *
 * The engine reacts EARLIER than the policy's own step-up rules (one failure, not two): that advice
 * only takes effect when the cache is cold anyway (COLD-CACHE), so an early step-up costs no cache
 * premium. On a warm cache the policy refuses advice to go up (SWITCH-PAYBACK) and needs both
 * 6 clean turns and confidence >= 0.7 to go down (STEP-DOWN-CLEAN).
 *
 * [assume] Every number below is an untuned starting value (KNOWN_GAPS G-010); tuning runs (plan
 * T25) may change them. contextTokens is not used: the logistic engine (T23) gets prefix size.
 */
import type { ThinkingLevel } from "../types";
import type { Advice, Engine, EngineInput, EngineTiers } from "./engine";
import { hasEasy, hasHard } from "./hints";

export const RULES_ENGINE_NAME = "rules";

export const ENGINE_RULE_IDS = [
  "E-TROUBLE",
  "E-CLEAN-RUN",
  "E-HARD-TASK",
  "E-EASY-TASK",
  "E-NO-EVIDENCE",
] as const;
export type EngineRuleId = (typeof ENGINE_RULE_IDS)[number];

/** The settings above, in one place so tests and tuning can read them. */
export const RULES_SETTINGS = {
  /** E-TROUBLE: a failing-test turn counts if it is among the last this many turns. */
  failingTestWithinTurns: 3,
  /** E-TROUBLE: a region edited in this many turns... */
  repeatEdits: 2,
  /** ...within the last this many turns. */
  repeatWithinTurns: 6,
  /** E-CLEAN-RUN: trailing clean turns needed. */
  cleanTurns: 4,
  /** E-CLEAN-RUN confidence: base + perTurn * clean turns, at most max... */
  cleanBase: 0.5,
  cleanPerTurn: 0.05,
  cleanMax: 0.9,
  /** ...minus this when a hard-task hint is present. */
  hardTaskPenalty: 0.25,
  /** Confidence of a text-only rule (E-HARD-TASK, E-EASY-TASK): below STEP-DOWN-CLEAN's 0.7. */
  hintConfidence: 0.6,
  /** E-NO-EVIDENCE confidence. */
  noEvidenceConfidence: 0.5,
} as const;

export class RulesEngine implements Engine {
  readonly name = RULES_ENGINE_NAME;

  constructor(private readonly tiers: EngineTiers) {
    if (tiers.names.length === 0) throw new Error("RulesEngine: the policy has no tiers.");
    if (!tiers.names.includes(tiers.start)) {
      throw new Error(`RulesEngine: start tier "${tiers.start}" is not a tier.`);
    }
  }

  recommend(input: EngineInput): Advice {
    const s = RULES_SETTINGS;
    const names = this.tiers.names;
    const top = names.length - 1;
    const currentIndex = input.currentTier === null ? -1 : names.indexOf(input.currentTier);
    const knownCurrent = currentIndex !== -1;
    const current = knownCurrent ? currentIndex : names.indexOf(this.tiers.start);
    const hard = hasHard(input.taskHints);
    const advise = (
      rank: number,
      rule: EngineRuleId,
      confidence: number,
      why: string,
      thinkingLevel: ThinkingLevel = input.requestedThinkingLevel,
    ): Advice => ({
      tier: names[Math.min(Math.max(rank, 0), top)] ?? this.tiers.start,
      thinkingLevel,
      confidence: round(confidence),
      rule,
      why,
    });

    const trouble = troubleSignals(input);
    if (trouble.length > 0) {
      return advise(
        current + 1,
        "E-TROUBLE",
        Math.min(0.9, 0.6 + 0.15 * (trouble.length - 1)),
        `run is in trouble (${trouble.join("; ")}): one tier up`,
        "high",
      );
    }

    const clean = trailingCleanTurns(input);
    if (clean >= s.cleanTurns) {
      const base = Math.min(s.cleanMax, s.cleanBase + s.cleanPerTurn * clean);
      const confidence = hard ? base - s.hardTaskPenalty : base;
      return advise(
        current - 1,
        "E-CLEAN-RUN",
        confidence,
        `${String(clean)} clean turns in a row${hard ? ", but the task looks hard" : ""}: one tier down`,
      );
    }

    if (hard) {
      return advise(
        top,
        "E-HARD-TASK",
        s.hintConfidence,
        `task hints ${input.taskHints.filter((h) => h.startsWith("hard:")).join(", ")}: top tier`,
        "high",
      );
    }

    if (hasEasy(input.taskHints)) {
      return advise(
        0,
        "E-EASY-TASK",
        s.hintConfidence,
        `task hints ${input.taskHints.join(", ")}: lowest tier`,
        "low",
      );
    }

    return advise(
      current,
      "E-NO-EVIDENCE",
      s.noEvidenceConfidence,
      knownCurrent ? "no signal either way: current tier" : "no signal yet: start tier",
    );
  }
}

/** Plain-words list of the trouble signals present; empty when the run looks fine. */
function troubleSignals(input: EngineInput): string[] {
  const s = RULES_SETTINGS;
  const found: string[] = [];
  const { failedCommandsInARow, turns } = input.signals;
  if (failedCommandsInARow > 0) found.push(`${String(failedCommandsInARow)} failed command(s)`);
  if (turns.slice(-s.failingTestWithinTurns).some((t) => t.testsFailed)) {
    found.push(`failing tests in the last ${String(s.failingTestWithinTurns)} turns`);
  }
  const counts = new Map<string, number>();
  for (const turn of turns.slice(-s.repeatWithinTurns)) {
    for (const region of new Set(turn.editedRegions)) {
      counts.set(region, (counts.get(region) ?? 0) + 1);
    }
  }
  const repeated = [...counts].filter(([, n]) => n >= s.repeatEdits).map(([region]) => region);
  if (repeated.length > 0) found.push(`re-edited ${repeated.sort().join(", ")}`);
  return found;
}

function trailingCleanTurns(input: EngineInput): number {
  const turns = input.signals.turns;
  let count = 0;
  for (let i = turns.length - 1; i >= 0 && turns[i]?.clean === true; i--) count++;
  return count;
}

/** Two decimals: confidences go into traces and are compared to policy thresholds. */
function round(x: number): number {
  return Math.round(Math.min(1, Math.max(0, x)) * 100) / 100;
}
