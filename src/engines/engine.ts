/**
 * The engine interface (BRIEF R2). An engine ADVISES: it names a tier, an effort and a confidence.
 * It never picks a physical model and never decides; the policy engine (src/policy/decide.ts) does.
 *
 * Both engines (rules, T20; logistic, T23) implement this one interface and read the same
 * EngineInput, so `engine:` in policy.yaml is the only thing that changes between them.
 *
 * EngineInput holds no message text. Task text reaches an engine only as hint ids (hints.ts), a
 * fixed vocabulary we wrote ourselves, so decision records stay free of prompt text and the trace
 * shows exactly which words moved the advice.
 */
import type { ColdReason } from "../cost/estimator";
import type { Recommendation } from "../policy/decide";
import type { SignalSnapshot } from "../signals/collector";
import type { RouteReason, ThinkingLevel } from "../types";

export interface EngineInput {
  readonly reason: RouteReason;
  readonly requestedThinkingLevel: ThinkingLevel;
  /** Tier of the model that served the previous call; null on the first call of a task. */
  readonly currentTier: string | null;
  /** Pi's estimate of the context size; null when unknown (first call, right after compaction). */
  readonly contextTokens: number | null;
  /** Run signals (collector.ts). Paths touched are left out: floors are the policy's job only. */
  readonly signals: Pick<SignalSnapshot, "failedCommandsInARow" | "turns">;
  /** Why the current model's cache is cold, or null when warm. */
  readonly cacheCold: ColdReason | null;
  /** Hint ids from the latest user message (hints.ts), e.g. "hard:refactor". */
  readonly taskHints: readonly string[];
}

/** An engine's advice: the policy's Recommendation plus the engine rule that produced it. */
export interface Advice extends Recommendation {
  /** Engine rule id (E-*), or the model name for a trained engine. Written into the trace. */
  readonly rule: string;
}

export interface Engine {
  /** As in policy.yaml `engine:` and in the trace's `engine.name`. */
  readonly name: string;
  /** Pure: same input, same advice. Must not throw for any well-formed input. */
  recommend(input: EngineInput): Advice;
}

/** What an engine knows about the policy: tier names only, cheapest first. No rules, no floors. */
export interface EngineTiers {
  readonly names: readonly string[];
  readonly start: string;
}
