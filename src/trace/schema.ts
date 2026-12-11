import type { CallEstimate, CallShape, ColdReason, SwitchEstimate } from "../cost/estimator";
import type { Advice } from "../engines/engine";
import type { RouteMode, RuleId } from "../policy/decide";
import type { ErrorClass } from "../policy/errors";
import type { SwitchLoss } from "../switch";
import type { ModelRef, RouteInput, ThinkingLevel } from "../types";

/**
 * Bump when a field changes meaning, so old traces can still be read correctly.
 * v2: plugin_loaded.policy. v3: engine advice + policy decision split (engine.output = Advice,
 * policy = rule, blockedBy, why, mode, state); `Decision` removed. v4: engine.inputs.signals.turnsTotal
 * (absolute turn count; training labels need it, `turns` is a 20-turn window). v5: errorClass on
 * decision records (FAILOVER by error class, plan T21b). v6: `subtask` records (sub-task routing,
 * plan T24).
 */
export const TRACE_SCHEMA_VERSION = 6;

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
    /** Engine input = these + policy.state.currentTier + policy.state.cacheCold. */
    readonly inputs: RouteInput;
    /** The engine's advice; null when the engine threw (see `error`) or the route failed first. */
    readonly output: Advice | null;
    readonly error: string | null;
  };
  /** The policy engine's decision: the one rule that decided, and what it held back. */
  readonly policy: {
    /** Null when no decision was possible (outcome route_failed). */
    readonly rule: RuleId | null;
    readonly blockedBy: readonly RuleId[];
    readonly why: string | null;
    readonly mode: RouteMode;
    /** Everything else the policy read, so scripts/replay can re-run a new policy on this record. */
    readonly state: PolicyState;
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
  /** FAILOVER class of a provider error (outcome "error"); null otherwise. Read from `error`. */
  readonly errorClass: ErrorClass | null;
  /** From route() to the end of the assistant message, streaming included. */
  readonly requestDurationMs: number | null;
}

/** The per-task state the policy read for one decision (besides inputs, advice and estimate). */
export interface PolicyState {
  /** Tier of the previous model; null on the first call or when it is no longer allowed. */
  readonly currentTier: string | null;
  readonly cacheCold: ColdReason | null;
  /** One Pi session = one task (Harbor runs one task per session). */
  readonly task: {
    readonly switches: number;
    readonly turnsSinceLastSwitch: number | null;
    readonly referenceCostUsd: number;
  };
  /** FAILOVER: models cooling down at decision time ("provider/model-id"). */
  readonly coolingDown: readonly string[];
  /** LATENCY-TARGET: models skipped for step-ups at decision time. */
  readonly slow: readonly string[];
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
    readonly newInputTokens:
      "context_minus_prefix" | "estimated_context_minus_prefix" | "unknown_counted_as_zero";
    readonly expectedOutputTokens: "previous_call_output" | "first_call";
  };
  readonly stay: CallEstimate;
  /** One entry per other allowed model. */
  readonly switches: readonly SwitchEstimate[];
}

/**
 * One sub-task (the second routing level, src/subtask/): the written spec, the policy's choice for
 * it, what that choice was expected to cost, and what the child process actually used.
 */
export interface SubtaskRecord {
  readonly type: "subtask";
  readonly schemaVersion: number;
  readonly ts: string;
  readonly sessionId: string;
  /** Order among this session's sub-tasks, from 1. */
  readonly subtaskSeq: number;
  /** seq of the parent's latest decision record: the call whose tool call started this sub-task. */
  readonly parentSeq: number;
  /** The whole context the child gets is renderSpec(spec); fields capped, sha256 over the full prompt. */
  readonly spec: {
    readonly goal: string;
    readonly context: string;
    readonly files: readonly string[];
    readonly deliverable: string;
    readonly readOnly: boolean;
    readonly promptChars: number;
    readonly sha256: string;
  };
  readonly engine: {
    readonly name: string;
    readonly taskHints: readonly string[];
    readonly output: Advice | null;
    readonly error: string | null;
  };
  readonly policy: {
    readonly rule: RuleId | null;
    readonly blockedBy: readonly RuleId[];
    readonly why: string | null;
    readonly mode: RouteMode;
    readonly state: PolicyState;
  };
  readonly chosen: (ModelRef & { readonly thinkingLevel: ThinkingLevel }) | null;
  /** Always cold: a fresh context has nothing cached. Prices the spec as new input on `chosen`. */
  readonly estimate: CallEstimate | null;
  /** What the parent keeps: its context and its prompt cache are untouched by a sub-task. */
  readonly parentContextChanged: false;
  readonly calls: number;
  /** Sum over the child's assistant messages, as the provider reported them. */
  readonly actual: ReportedUsage | null;
  readonly referenceCostUsd: number | null;
  readonly outcome: "completed" | "error" | "aborted" | "route_failed" | "spawn_failed";
  readonly error: string | null;
  readonly errorClass: ErrorClass | null;
  readonly durationMs: number | null;
  readonly deliverableChars: number;
}

export type TraceRecord = PluginLoadedRecord | DecisionRecord | SubtaskRecord;
