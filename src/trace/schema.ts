import type { CallEstimate, CallShape, SwitchEstimate } from "../cost/estimator";
import type { SwitchLoss } from "../switch";
import type { Decision, ModelRef, RouteInput, ThinkingLevel } from "../types";

/** Bump when a field changes meaning, so old traces can still be read correctly. */
export const TRACE_SCHEMA_VERSION = 2;

/** Token counts as the provider reported them through Pi (pi-ai `Usage`). */
export interface ReportedUsage {
  /** Input tokens billed at the uncached rate. */
  readonly uncachedInput: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  /** Subset of cacheWrite with 1h retention; only Anthropic reports it. */
  readonly cacheWrite1h: number | null;
  /** All output tokens, reasoning included. */
  readonly output: number;
  /** Subset of `output`, already counted in it. Never add it to output (SOURCES M21). */
  readonly reasoningSubsetOfOutput: number | null;
  /**
   * Cost Pi computed from its model catalog. An estimate at list prices, not the provider's bill.
   */
  readonly piCatalogCostUsd: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly total: number;
  };
}

export type DecisionOutcome =
  /** The provider answered. */
  | "completed"
  /** The provider returned an error response. */
  | "error"
  | "aborted"
  /** The response did not finish normally (Pi stop reason "pending" or "deferred"). */
  | "incomplete"
  /** The router could not produce a usable model; Pi ends the request with an error. */
  | "route_failed"
  /** No assistant message followed (e.g. a compaction summary request, or the session ended). */
  | "no_response_observed";

export interface PluginLoadedRecord {
  readonly type: "plugin_loaded";
  readonly schemaVersion: number;
  readonly ts: string;
  readonly sessionId: string;
  readonly routerVersion: string;
  readonly piVersion: string;
  readonly engine: string;
  readonly defaultModel: ModelRef | null;
  /**
   * Which policy this session runs under (schema v2). `sha256` covers policy.yaml and prices.yaml
   * byte for byte, so a trace can be matched to the exact files that produced its decisions.
   */
  readonly policy: {
    readonly version: string;
    readonly pricesVersion: string;
    readonly sha256: string;
  };
}

export interface DecisionRecord {
  readonly type: "decision";
  readonly schemaVersion: number;
  readonly ts: string;
  readonly sessionId: string;
  /** 1-based order of decisions in this session. */
  readonly seq: number;
  readonly engine: {
    readonly name: string;
    readonly inputs: RouteInput;
    readonly output: Decision | null;
  };
  readonly policy: {
    readonly rule: string | null;
    /** The skeleton has no separate policy layer yet (T18). */
    readonly outcome: "not_implemented";
  };
  readonly previous: ModelRef | null;
  readonly chosen: (ModelRef & { readonly thinkingLevel: ThinkingLevel }) | null;
  readonly switched: boolean;
  readonly loses: readonly SwitchLoss[];
  /** Null when the current model has no price row (not an allowed model) or no prices are loaded. */
  readonly estimate: DecisionEstimate | null;
  /**
   * The model the assistant message says answered; checks that the route took effect.
   * Observed 2026-12-08 (docs/experiments/2026-12-08-t07-skeleton-smoke.md, F4): when Pi itself
   * rejects a route, this names the VIRTUAL model (copperline/auto), so it can differ from `chosen`.
   */
  readonly dispatched: {
    readonly provider: string;
    readonly model: string;
    readonly thinkingLevel: string | null;
  } | null;
  readonly actual: ReportedUsage | null;
  readonly outcome: DecisionOutcome;
  readonly error: string | null;
  /** From route() to the end of the assistant message, streaming included. */
  readonly requestDurationMs: number | null;
}

/**
 * Stay-versus-switch prices for the next call, computed BEFORE it is sent (BRIEF R3).
 * "Current" is the model that served the previous call (the start model on the first call).
 */
export interface DecisionEstimate {
  readonly current: ModelRef;
  readonly shape: CallShape;
  /** Where each number in `shape` came from, so a bad estimate can be traced to its input. */
  readonly shapeSource: {
    readonly prefixTokens: "previous_call_input" | "first_call";
    readonly newInputTokens: "context_minus_prefix" | "unknown_counted_as_zero";
    readonly expectedOutputTokens: "previous_call_output" | "first_call";
  };
  readonly stay: CallEstimate;
  /** One entry per other allowed model. */
  readonly switches: readonly SwitchEstimate[];
}

export type TraceRecord = PluginLoadedRecord | DecisionRecord;
