/**
 * Shared shapes of the routing core. Nothing here imports Pi, so the core stays testable without it.
 */

/** A physical model, as Pi's model registry names it. */
export interface ModelRef {
  readonly provider: string;
  readonly id: string;
}

/** Pi's thinking levels (docs/extensions.md, pi.getThinkingLevel). */
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** Why Pi is making this request (docs/virtual-models.md, "Route requests"). */
export type RouteReason = "user" | "continuation" | "retry" | "direct";

/**
 * Observable features of one routing request. Deliberately holds no message content (only hint
 * ids): traces stay safe to commit, and no policy rule can depend on task text.
 */
export interface RouteInput {
  readonly reason: RouteReason;
  readonly requestedThinkingLevel: ThinkingLevel;
  readonly previous: {
    readonly model: ModelRef;
    readonly thinkingLevel: ThinkingLevel | null;
  } | null;
  /** Size of the context this request sends, in tokens, or null when unknown. */
  readonly contextTokens: number | null;
  /**
   * Where contextTokens came from: Pi's context usage (last reported usage + estimate of what came
   * after), or, when Pi has none (always on the first call, F8), Pi's own `estimateTokens`
   * (characters / 4, system prompt and tool definitions included) summed over the request.
   */
  readonly contextTokensSource:
    "pi_context_usage" | "pi_estimate_tokens" | "subtask_spec_chars" | "unknown";
  readonly messageCount: number;
  /** Run signals from tool events so far (src/signals/collector.ts). No message text. */
  readonly signals: {
    readonly pathsTouched: readonly string[];
    readonly failedCommandsInARow: number;
    readonly turns: readonly {
      readonly testsFailed: boolean;
      readonly editedRegions: readonly string[];
      readonly clean: boolean;
    }[];
    /** All turns finished so far (`turns` keeps only the latest 20). */
    readonly turnsTotal: number;
  };
  /**
   * Seconds since the previous routed request *started*. Provider cache lifetimes are measured
   * from the start of the request that wrote or read the entry (SOURCES M3).
   */
  readonly secondsSinceLastRequestStart: number | null;
  /**
   * Hint ids from the latest user message (src/engines/hints.ts), e.g. "hard:refactor". The only
   * trace of task text: a fixed vocabulary, never the text itself. Read by engines, never by policy.
   */
  readonly taskHints: readonly string[];
}

export function formatModel(model: ModelRef): string {
  return `${model.provider}/${model.id}`;
}

export function sameModel(a: ModelRef, b: ModelRef): boolean {
  return a.provider === b.provider && a.id === b.id;
}

/** Pi's thinking levels, lowest first. */
export const THINKING_LEVELS: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/** The higher of two thinking levels (floors only ever raise effort). */
export function maxThinkingLevel(a: ThinkingLevel, b: ThinkingLevel): ThinkingLevel {
  return THINKING_LEVELS.indexOf(a) >= THINKING_LEVELS.indexOf(b) ? a : b;
}
