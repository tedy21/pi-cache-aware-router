/**
 * Engine E-B: logistic regression over session features. No LLM. One number comes out:
 *
 *   p = P(the run hits trouble in the next turns) = sigmoid(bias + Σ weight_i × feature_i)
 *
 *   p >= thresholds.up    → one tier UP, effort high, confidence p
 *   p <= thresholds.down  → one tier DOWN, confidence 1 - p   (STEP-DOWN-CLEAN needs >= 0.7)
 *   otherwise             → the current tier, confidence max(p, 1 - p)
 *
 * One fixed guard, not learned: no step-down advice while a failure signal is live (a failed
 * command, or a failing test in the last 3 turns). Weights learned on few traces could otherwise
 * trade a live failure against a long clean history; the engine contract forbids that.
 *
 * Weights live in logistic-weights.json. `status: "prior"` = set by hand to behave like the rules
 * engine, NOT trained; scripts/train-logistic.ts replaces them with trained ones (plan T25).
 */
import { readFileSync } from "node:fs";
import type { ThinkingLevel } from "../types";
import type { Advice, Engine, EngineInput, EngineTiers } from "./engine";
import { hasEasy, hasHard } from "./hints";

export const LOGISTIC_ENGINE_NAME = "logistic";
export const LOGISTIC_RULE = "LOGISTIC";

/** Feature order = weight order. The weights file must list the same names. */
export const LOGISTIC_FEATURES = [
  "failedCommands",
  "failingTestTurns",
  "repeatedEdit",
  "cleanRun",
  "turns",
  "logContext",
  "hardHint",
  "easyHint",
] as const;

/** Every feature is scaled into [0, 1], so weights are comparable and training is stable. */
export function features(input: EngineInput): number[] {
  const { failedCommandsInARow, turns } = input.signals;
  const recent = turns.slice(-3);
  const counts = new Map<string, number>();
  for (const turn of turns.slice(-6)) {
    for (const region of new Set(turn.editedRegions)) {
      counts.set(region, (counts.get(region) ?? 0) + 1);
    }
  }
  let clean = 0;
  for (let i = turns.length - 1; i >= 0 && turns[i]?.clean === true; i--) clean++;
  return [
    Math.min(failedCommandsInARow, 5) / 5,
    recent.filter((t) => t.testsFailed).length / 3,
    [...counts.values()].some((n) => n >= 2) ? 1 : 0,
    Math.min(clean, 10) / 10,
    Math.min(turns.length, 20) / 20,
    input.contextTokens === null ? 0 : Math.min(Math.log10(input.contextTokens + 1) / 6, 1),
    hasHard(input.taskHints) ? 1 : 0,
    hasEasy(input.taskHints) ? 1 : 0,
  ];
}

export interface LogisticWeights {
  readonly version: number;
  readonly status: "prior" | "trained";
  readonly features: readonly string[];
  readonly weights: readonly number[];
  readonly bias: number;
  readonly thresholds: { readonly up: number; readonly down: number };
  /** Null for a prior. */
  readonly trainedOn: {
    readonly date: string;
    readonly traceFiles: number;
    readonly examples: number;
    readonly positives: number;
    readonly horizonTurns: number;
  } | null;
  readonly note: string;
}

export class WeightsError extends Error {
  constructor(problems: readonly string[]) {
    super(`logistic-weights.json is invalid:\n  - ${problems.join("\n  - ")}`);
    this.name = "WeightsError";
  }
}

/** Checks shape AND meaning; lists every problem. A bad weights file stops the router loading. */
export function parseWeights(data: unknown): LogisticWeights {
  const problems: string[] = [];
  const d = (data ?? {}) as Record<string, unknown>;
  const finite = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  if (!Number.isInteger(d["version"])) problems.push("version: an integer is required");
  if (d["status"] !== "prior" && d["status"] !== "trained")
    problems.push('status: "prior" or "trained"');
  const names = d["features"];
  if (
    !Array.isArray(names) ||
    names.length !== LOGISTIC_FEATURES.length ||
    names.some((n, i) => n !== LOGISTIC_FEATURES[i])
  ) {
    problems.push(`features: must be exactly [${LOGISTIC_FEATURES.join(", ")}] in this order`);
  }
  const weights = d["weights"];
  if (
    !Array.isArray(weights) ||
    weights.length !== LOGISTIC_FEATURES.length ||
    !weights.every(finite)
  ) {
    problems.push(`weights: ${String(LOGISTIC_FEATURES.length)} finite numbers are required`);
  }
  if (!finite(d["bias"])) problems.push("bias: a finite number is required");
  const t = (d["thresholds"] ?? {}) as Record<string, unknown>;
  const up = t["up"];
  const down = t["down"];
  if (typeof up !== "number" || typeof down !== "number" || !(down > 0 && down < up && up < 1)) {
    problems.push("thresholds: need 0 < down < up < 1");
  }
  if (d["status"] === "trained" && (d["trainedOn"] === null || typeof d["trainedOn"] !== "object"))
    problems.push("trainedOn: required when status is trained");
  if (d["status"] === "prior" && d["trainedOn"] !== null)
    problems.push("trainedOn: must be null for a prior");
  if (typeof d["note"] !== "string") problems.push("note: a string is required");
  if (problems.length > 0) throw new WeightsError(problems);
  return data as LogisticWeights;
}

export const WEIGHTS_URL = new URL("./logistic-weights.json", import.meta.url);

export function loadWeights(url: URL = WEIGHTS_URL): LogisticWeights {
  return parseWeights(JSON.parse(readFileSync(url, "utf8")) as unknown);
}

export function probability(weights: LogisticWeights, x: readonly number[]): number {
  let z = weights.bias;
  x.forEach((value, i) => (z += (weights.weights[i] ?? 0) * value));
  return 1 / (1 + Math.exp(-z));
}

export class LogisticEngine implements Engine {
  readonly name = LOGISTIC_ENGINE_NAME;

  constructor(
    private readonly tiers: EngineTiers,
    private readonly model: LogisticWeights,
  ) {
    if (tiers.names.length === 0) throw new Error("LogisticEngine: the policy has no tiers.");
    if (!tiers.names.includes(tiers.start)) {
      throw new Error(`LogisticEngine: start tier "${tiers.start}" is not a tier.`);
    }
  }

  recommend(input: EngineInput): Advice {
    const names = this.tiers.names;
    const index = input.currentTier === null ? -1 : names.indexOf(input.currentTier);
    const current = index === -1 ? names.indexOf(this.tiers.start) : index;
    const x = features(input);
    const p = probability(this.model, x);
    const { up, down } = this.model.thresholds;
    const failureLive =
      input.signals.failedCommandsInARow > 0 ||
      input.signals.turns.slice(-3).some((t) => t.testsFailed);

    let rank = current;
    let confidence = Math.max(p, 1 - p);
    let thinkingLevel: ThinkingLevel = input.requestedThinkingLevel;
    let verdict = "current tier";
    if (p >= up) {
      rank = current + 1;
      confidence = p;
      thinkingLevel = "high";
      verdict = "one tier up";
    } else if (p <= down && failureLive) {
      verdict = "current tier (guard: no step-down while a failure is live)";
    } else if (p <= down) {
      rank = current - 1;
      confidence = 1 - p;
      verdict = "one tier down";
    }
    return {
      tier: names[Math.min(Math.max(rank, 0), names.length - 1)] ?? this.tiers.start,
      thinkingLevel,
      confidence: Math.round(confidence * 100) / 100,
      rule: LOGISTIC_RULE,
      why: `p(trouble)=${p.toFixed(2)} [${this.model.status}; ${topContributions(this.model, x)}]: ${verdict}`,
    };
  }
}

/** The three features that moved p the most, signed, for the trace's `why`. */
function topContributions(model: LogisticWeights, x: readonly number[]): string {
  const parts = LOGISTIC_FEATURES.map((name, i) => ({
    name,
    c: (model.weights[i] ?? 0) * (x[i] ?? 0),
  }))
    .filter((p) => p.c !== 0)
    .sort((a, b) => Math.abs(b.c) - Math.abs(a.c))
    .slice(0, 3);
  return parts.length === 0
    ? "no feature active"
    : parts.map((p) => `${p.name} ${p.c > 0 ? "+" : ""}${p.c.toFixed(2)}`).join(", ");
}
