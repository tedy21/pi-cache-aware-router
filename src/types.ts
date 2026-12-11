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
 * Observable features of one routing request. Deliberately holds no message content:
 * traces stay safe to commit, and no routing rule can depend on raw task text.
 */
export interface RouteInput {
  readonly reason: RouteReason;
  readonly requestedThinkingLevel: ThinkingLevel;
  readonly previous: {
    readonly model: ModelRef;
    readonly thinkingLevel: ThinkingLevel | null;
  } | null;
  /** Pi's estimate of the current context size, or null when unknown (e.g. right after compaction). */
  readonly contextTokens: number | null;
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
  };
  /**
   * Seconds since the previous routed request *started*. Provider cache lifetimes are measured
   * from the start of the request that wrote or read the entry (SOURCES M3).
   */
  readonly secondsSinceLastRequestStart: number | null;
}

/** What the router decided for one request, with a plain-words reason. */
export interface Decision {
  readonly model: ModelRef;
  readonly thinkingLevel: ThinkingLevel;
  /** 0..1. */
  readonly confidence: number;
  /** Stable rule id, shared by code, tests, traces and (later) POLICY.md. */
  readonly rule: string;
  readonly why: string;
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
