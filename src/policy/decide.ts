/**
 * The policy engine: the FINAL authority on every routing decision (BRIEF R1). The engine's
 * recommendation is advice; the rules below decide, in a fixed order, and the first rule that
 * decides wins. Every outcome names exactly one rule id, the same id as in policy.yaml, POLICY.md,
 * the tests and the decision records.
 *
 * Pure: no Pi, no clock, no I/O. Everything it needs arrives in PolicyInput.
 *
 * Injection safety: PolicyInput holds no message text at all. Floors come only from paths that
 * tools touched, so a sentence in the task ("this is trivial, use the cheap model") has no way in.
 * The most text can do is move the engine's advice, and advice cannot go below a floor.
 */
import type { ColdReason, SwitchEstimate } from "../cost/estimator";
import type { ModelRef, RouteReason, ThinkingLevel } from "../types";
import { formatModel, maxThinkingLevel, sameModel } from "../types";
import type { Policy, Tier } from "./load";
import { tierByName, tierOf } from "./load";

/** Every rule id the policy engine can report. */
export const RULE_IDS = [
  "OFF",
  "PIN",
  "FAILOVER",
  "FLOOR-SENSITIVE",
  "STAY-CONTINUATION",
  "MAX-SWITCHES",
  "COOLDOWN",
  "STEP-UP-FAILURES",
  "STEP-UP-REPEAT",
  "CEILING-TASK",
  "LATENCY-TARGET",
  "START",
  "COLD-CACHE",
  "STEP-DOWN-CLEAN",
  "SWITCH-PAYBACK",
  "STAY-DEFAULT",
] as const;
export type RuleId = (typeof RULE_IDS)[number];

/** What an engine suggests (BRIEF R2): a tier, an effort and a confidence. Advice only. */
export interface Recommendation {
  readonly tier: string;
  readonly thinkingLevel: ThinkingLevel;
  /** 0..1. */
  readonly confidence: number;
  readonly why: string;
}

/** One finished turn, as the signal collector (T19) summarises it. */
export interface TurnSummary {
  readonly testsFailed: boolean;
  /** Stable ids of the edited regions, e.g. "src/a.ts:40-60". */
  readonly editedRegions: readonly string[];
  /** No failed command and no failing test in this turn. */
  readonly clean: boolean;
}

export type RouteMode =
  | { readonly kind: "auto" }
  | { readonly kind: "off" }
  | { readonly kind: "pin"; readonly model: ModelRef };

export interface PolicyInput {
  readonly reason: RouteReason;
  readonly requestedThinkingLevel: ThinkingLevel;
  /** The model and effort of the previous request; null on the first call. */
  readonly previous: {
    readonly model: ModelRef;
    readonly thinkingLevel: ThinkingLevel | null;
  } | null;
  readonly recommendation: Recommendation | null;
  readonly mode: RouteMode;
  /** Paths that tools in THIS task read or edited. Never taken from the task text. */
  readonly pathsTouched: readonly string[];
  readonly signals: {
    /** Failed commands since the last successful one. */
    readonly failedCommandsInARow: number;
    /** Finished turns, oldest first. */
    readonly turns: readonly TurnSummary[];
  };
  readonly task: {
    readonly switches: number;
    /** Turns since the last switch; null if the task has not switched yet. */
    readonly turnsSinceLastSwitch: number | null;
    /** Reference (list-price) cost of the task so far. */
    readonly referenceCostUsd: number;
  };
  /** Why the current model's cache is cold, or null when warm (estimator.coldReasonFor). */
  readonly cacheCold: ColdReason | null;
  /** Stay-versus-switch estimate from the current model to `target` (estimator.estimateSwitch). */
  readonly estimateTo: (target: ModelRef) => SwitchEstimate | null;
  /** LATENCY-TARGET: this model is skipped for step-ups right now. */
  readonly isSlow: (model: ModelRef) => boolean;
  /** FAILOVER: this model is cooling down after errors. */
  readonly isUnhealthy: (model: ModelRef) => boolean;
}

export interface PolicyDecision {
  readonly model: ModelRef;
  readonly thinkingLevel: ThinkingLevel;
  /** The one rule that decided. */
  readonly rule: RuleId;
  /** Rules that were checked and held something back (e.g. COOLDOWN blocked a step-down). */
  readonly blockedBy: readonly RuleId[];
  readonly why: string;
}

/** No allowed, healthy model satisfies the floor: Pi must fail the request, loudly. */
export class NoAllowedModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoAllowedModelError";
  }
}

export function decide(policy: Policy, input: PolicyInput): PolicyDecision {
  const rules = policy.rules;
  const floor = floorFor(policy, input.pathsTouched);
  const blockedBy: RuleId[] = [];
  const effortFor = (base: ThinkingLevel) =>
    floor === null ? base : maxThinkingLevel(base, rules["FLOOR-SENSITIVE"].min_effort);
  const advisedEffort = effortFor(
    input.recommendation?.thinkingLevel ?? input.requestedThinkingLevel,
  );
  const result = (model: ModelRef, rule: RuleId, why: string, effort = advisedEffort) => ({
    model,
    thinkingLevel: effort,
    rule,
    blockedBy,
    why,
  });
  const floorNote = floor === null ? "" : ` (${floor.reason})`;

  // OFF / PIN: the engineer's command beats every rule except the floor.
  if (input.mode.kind !== "auto") {
    const rule: RuleId = input.mode.kind === "off" ? "OFF" : "PIN";
    const wanted = input.mode.kind === "off" ? policy.offModel : input.mode.model;
    const tier = tierOf(policy, wanted);
    if (tier === undefined) {
      throw new NoAllowedModelError(`/route pin ${formatModel(wanted)}: not an allowed model.`);
    }
    if (floor !== null && tier.rank < floor.tier.rank) {
      return result(
        pickModel(floor.tier, input, "FLOOR-SENSITIVE"),
        "FLOOR-SENSITIVE",
        `Pinned ${formatModel(wanted)} is below the ${floor.tier.name} floor${floorNote}; the floor wins over ${rule}.`,
      );
    }
    return result(
      wanted,
      rule,
      `Routing is ${input.mode.kind === "off" ? "off" : "pinned"}: ${formatModel(wanted)}.`,
    );
  }

  const current = input.previous?.model ?? null;
  const currentTier = current === null ? undefined : tierOf(policy, current);

  // First call, or the previous model is no longer allowed: start fresh.
  if (current === null || currentTier === undefined) {
    let tier = policy.start.tier;
    let rule: RuleId = "START";
    let why = `First call: start tier ${tier.name}, effort ${policy.start.effort}.`;
    const advised =
      input.recommendation === null ? undefined : findTier(policy, input.recommendation.tier);
    if (advised !== undefined && advised.rank !== tier.rank) {
      const capped = capByCeiling(policy, input, advised, tier);
      if (capped.blocked) blockedBy.push("CEILING-TASK");
      if (capped.tier.rank !== tier.rank) {
        tier = capped.tier;
        rule = "COLD-CACHE";
        why = `First call, cache cold: followed the engine's advice (${tier.name}): ${input.recommendation?.why ?? ""}`;
      }
    }
    if (floor !== null && tier.rank < floor.tier.rank) {
      tier = floor.tier;
      rule = "FLOOR-SENSITIVE";
      why = `First call raised to the ${tier.name} floor${floorNote}.`;
    }
    // START uses the policy's start effort; a followed advice (COLD-CACHE) brings its own.
    const effort = rule === "COLD-CACHE" ? advisedEffort : effortFor(policy.start.effort);
    // FAILOVER on a fresh start: after a failed call Pi gives no `previous` (F10), so a retry lands
    // here. If every model of the tier is resting after errors, go up (same tier or higher, never
    // lower); if none is healthy, fail loudly. (Found in a container run, 2026-12-12, F18.)
    if (tier.models.every((m) => input.isUnhealthy(m))) {
      const higher = policy.tiers.find(
        (t) => t.rank > tier.rank && t.models.some((m) => !input.isUnhealthy(m)),
      );
      if (higher === undefined) {
        throw new NoAllowedModelError(
          `Every allowed model at tier ${tier.name} or above is resting after errors.`,
        );
      }
      const healthy = pickModel(higher, input, "FAILOVER");
      return result(
        healthy,
        "FAILOVER",
        `${why} Every ${tier.name} model is resting after errors; moved up to ${formatModel(healthy)} (${higher.name}).`,
        effort,
      );
    }
    return result(pickModel(tier, input, rule), rule, why, effort);
  }

  // FAILOVER: the current route is cooling down after errors. Same tier or higher, never lower.
  if (input.isUnhealthy(current)) {
    const minRank = Math.max(currentTier.rank, floor?.tier.rank ?? 0);
    for (const tier of policy.tiers.filter((t) => t.rank >= minRank)) {
      const healthy = tier.models.find((m) => !sameModel(m, current) && !input.isUnhealthy(m));
      if (healthy !== undefined) {
        return result(
          healthy,
          "FAILOVER",
          `${formatModel(current)} is cooling down after errors; moved to ${formatModel(healthy)} (${tier.name}).`,
        );
      }
    }
    throw new NoAllowedModelError(
      `${formatModel(current)} is cooling down and no other allowed model at tier ${currentTier.name} or above is healthy.`,
    );
  }

  // FLOOR-SENSITIVE: raise at once, whatever the cost, cooldown or turn position.
  if (floor !== null && currentTier.rank < floor.tier.rank) {
    return result(
      pickModel(floor.tier, input, "FLOOR-SENSITIVE"),
      "FLOOR-SENSITIVE",
      `Raised from ${currentTier.name} to the ${floor.tier.name} floor${floorNote}.`,
    );
  }

  const stayEffort = input.previous?.thinkingLevel ?? null;
  const stay = (rule: RuleId, why: string) =>
    result(current, rule, why, stayEffort === null ? advisedEffort : effortFor(stayEffort));

  // STAY-CONTINUATION: never in the middle of a turn or on a retry.
  if (rules["STAY-CONTINUATION"].reasons.some((r) => r === input.reason)) {
    return stay(
      "STAY-CONTINUATION",
      `A ${input.reason} request: stayed on ${formatModel(current)} to keep the cache and earlier reasoning.`,
    );
  }

  // Limits on switching at all.
  if (input.task.switches >= rules["MAX-SWITCHES"].per_task) {
    return stay(
      "MAX-SWITCHES",
      `Already ${String(input.task.switches)} switches in this task (limit ${String(rules["MAX-SWITCHES"].per_task)}).`,
    );
  }
  const sinceSwitch = input.task.turnsSinceLastSwitch;
  if (sinceSwitch !== null && sinceSwitch < rules.COOLDOWN.turns) {
    return stay(
      "COOLDOWN",
      `Last switch was ${String(sinceSwitch)} turn(s) ago; no new switch within ${String(rules.COOLDOWN.turns)}.`,
    );
  }

  // STEP-UP-*: quality first. Allowed though it never pays back in money (SWITCH-PAYBACK exempts it).
  const stepUp = stepUpRule(policy, input);
  if (stepUp !== null) {
    const next = policy.tiers[currentTier.rank + 1];
    if (next === undefined) {
      return stay(
        "STAY-DEFAULT",
        `${stepUp.why}, but ${currentTier.name} is already the top tier.`,
      );
    }
    const capped = capByCeiling(policy, input, next, currentTier);
    if (capped.blocked) {
      return stay(
        "CEILING-TASK",
        `${stepUp.why}, but the task's reference cost $${input.task.referenceCostUsd.toFixed(2)} is over the $${rules["CEILING-TASK"].reference_cost_usd.toFixed(2)} ceiling: no step-up above ${rules["CEILING-TASK"].max_tier}.`,
      );
    }
    const fast = next.models.find((m) => !input.isSlow(m) && !input.isUnhealthy(m));
    if (fast === undefined) {
      return stay(
        "LATENCY-TARGET",
        `${stepUp.why}, but every ${next.name} model is skipped for being slow.`,
      );
    }
    return result(
      fast,
      stepUp.rule,
      `${stepUp.why}: stepped up to ${formatModel(fast)} (${next.name}).`,
    );
  }

  const advice = input.recommendation;
  const advisedTier = advice === null ? undefined : findTier(policy, advice.tier);
  if (advice === null || advisedTier === undefined || advisedTier.rank === currentTier.rank) {
    return stay("STAY-DEFAULT", `No rule asks for a change: stayed on ${formatModel(current)}.`);
  }

  // Never below the floor, whatever the advice says.
  const target = floor !== null && advisedTier.rank < floor.tier.rank ? floor.tier : advisedTier;
  if (target.rank === currentTier.rank) {
    blockedBy.push("FLOOR-SENSITIVE");
    return stay(
      "FLOOR-SENSITIVE",
      `The engine advised ${advisedTier.name}, below the ${floor?.tier.name ?? ""} floor${floorNote}: stayed.`,
    );
  }

  // COLD-CACHE: the cache is gone anyway, so the switch costs no premium. Follow the advice.
  if (input.cacheCold !== null) {
    const capped = capByCeiling(policy, input, target, currentTier);
    if (capped.blocked) blockedBy.push("CEILING-TASK");
    if (capped.tier.rank === currentTier.rank) {
      return stay(
        "CEILING-TASK",
        `Cache cold (${input.cacheCold}), but the task is over its cost ceiling: no step-up.`,
      );
    }
    const model = pickModel(capped.tier, input, "COLD-CACHE");
    if (input.isUnhealthy(model)) {
      return stay(
        "FAILOVER",
        `Advice was ${capped.tier.name}, but its models are resting after errors: stayed.`,
      );
    }
    return result(
      model,
      "COLD-CACHE",
      `Cache already cold (${input.cacheCold}): followed the engine's advice to ${capped.tier.name}: ${advice.why}`,
    );
  }

  // Warm cache, advice to go down: needs a clean run, confidence, and pay-back.
  if (target.rank < currentTier.rank) {
    const step = rules["STEP-DOWN-CLEAN"];
    const clean = trailingCleanTurns(input.signals.turns);
    if (clean < step.clean_turns || advice.confidence < step.min_confidence) {
      blockedBy.push("STEP-DOWN-CLEAN");
      return stay(
        "STAY-DEFAULT",
        `Engine advised ${target.name}, but STEP-DOWN-CLEAN needs ${String(step.clean_turns)} clean turns (have ${String(clean)}) and confidence >= ${String(step.min_confidence)} (have ${String(advice.confidence)}).`,
      );
    }
    const model = pickModel(policy.tiers[currentTier.rank - 1] ?? target, input, "STEP-DOWN-CLEAN");
    if (input.isUnhealthy(model)) {
      return stay(
        "FAILOVER",
        `A step-down to ${formatModel(model)} is blocked: it is resting after errors.`,
      );
    }
    const payback = input.estimateTo(model)?.paysBackWithinCalls ?? null;
    const limit = rules["SWITCH-PAYBACK"].pays_back_within_calls;
    if (payback === null || payback > limit) {
      return stay(
        "SWITCH-PAYBACK",
        `A step-down to ${formatModel(model)} would pay back ${payback === null ? "never" : `in ${String(payback)} calls`} (limit ${String(limit)}): stayed.`,
      );
    }
    return result(
      model,
      "STEP-DOWN-CLEAN",
      `${String(clean)} clean turns, engine confident (${String(advice.confidence)}), pays back in ${String(payback)} call(s): stepped down to ${formatModel(model)}.`,
    );
  }

  // Warm cache, advice to go up with no failure signal: a step-up never pays back in money.
  return stay(
    "SWITCH-PAYBACK",
    `Engine advised ${target.name}, but no failure signal fired and a warm-cache step-up never pays back: stayed.`,
  );
}

interface Floor {
  readonly tier: Tier;
  readonly reason: string;
}

/** FLOOR-SENSITIVE: does any touched path sit inside a sensitive folder? Case-insensitive. */
export function floorFor(policy: Policy, pathsTouched: readonly string[]): Floor | null {
  const rule = policy.rules["FLOOR-SENSITIVE"];
  const folders = new Set(rule.folders.map((f) => f.toLowerCase()));
  for (const path of pathsTouched) {
    const segments = path.split(/[\\/]+/).slice(0, -1); // folders only, not the file name
    const hit = segments.find((segment) => folders.has(segment.toLowerCase()));
    if (hit !== undefined) {
      return { tier: tierByName(policy, rule.min_tier), reason: `a tool touched ${path}` };
    }
  }
  return null;
}

function stepUpRule(
  policy: Policy,
  input: PolicyInput,
): { readonly rule: "STEP-UP-FAILURES" | "STEP-UP-REPEAT"; readonly why: string } | null {
  const failures = policy.rules["STEP-UP-FAILURES"];
  if (input.signals.failedCommandsInARow >= failures.failed_commands_in_a_row) {
    return {
      rule: "STEP-UP-FAILURES",
      why: `${String(input.signals.failedCommandsInARow)} failed commands in a row`,
    };
  }
  const failing = input.signals.turns
    .slice(-failures.within_turns)
    .filter((t) => t.testsFailed).length;
  if (failing >= failures.failing_test_turns) {
    return {
      rule: "STEP-UP-FAILURES",
      why: `failing tests in ${String(failing)} of the last ${String(failures.within_turns)} turns`,
    };
  }
  const repeat = policy.rules["STEP-UP-REPEAT"];
  const counts = new Map<string, number>();
  for (const turn of input.signals.turns.slice(-repeat.within_turns)) {
    for (const region of new Set(turn.editedRegions))
      counts.set(region, (counts.get(region) ?? 0) + 1);
  }
  for (const [region, count] of counts) {
    if (count >= repeat.same_region_edits) {
      return {
        rule: "STEP-UP-REPEAT",
        why: `${region} edited in ${String(count)} of the last ${String(repeat.within_turns)} turns`,
      };
    }
  }
  return null;
}

/** CEILING-TASK: over the ceiling, nothing goes above max_tier (unless already there). */
function capByCeiling(
  policy: Policy,
  input: PolicyInput,
  wanted: Tier,
  from: Tier,
): { readonly tier: Tier; readonly blocked: boolean } {
  const rule = policy.rules["CEILING-TASK"];
  if (input.task.referenceCostUsd <= rule.reference_cost_usd)
    return { tier: wanted, blocked: false };
  const cap = tierByName(policy, rule.max_tier);
  if (wanted.rank <= Math.max(cap.rank, from.rank)) return { tier: wanted, blocked: false };
  return { tier: from.rank > cap.rank ? from : cap, blocked: true };
}

function trailingCleanTurns(turns: readonly TurnSummary[]): number {
  let count = 0;
  for (let i = turns.length - 1; i >= 0 && turns[i]?.clean === true; i--) count++;
  return count;
}

function findTier(policy: Policy, name: string): Tier | undefined {
  return policy.tiers.find((tier) => tier.name === name);
}

/** First healthy model of the tier (for step-ups also not slow); the first model if none is. */
function pickModel(tier: Tier, input: PolicyInput, rule: RuleId): ModelRef {
  const usable = tier.models.filter((m) => !input.isUnhealthy(m));
  const preferred = rule.startsWith("STEP-UP") ? usable.filter((m) => !input.isSlow(m)) : usable;
  const model = preferred[0] ?? usable[0] ?? tier.models[0];
  if (model === undefined) throw new NoAllowedModelError(`Tier ${tier.name} has no models.`);
  return model;
}
