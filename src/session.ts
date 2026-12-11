import { decideSkeleton, SKELETON_ENGINE_NAME } from "./skeleton";
import { switchLosses } from "./switch";
import type {
  DecisionOutcome,
  DecisionRecord,
  PluginLoadedRecord,
  ReportedUsage,
} from "./trace/schema";
import { TRACE_SCHEMA_VERSION } from "./trace/schema";
import type { TraceSink } from "./trace/writer";
import type { Decision, ModelRef, RouteInput, ThinkingLevel } from "./types";
import { sameModel } from "./types";
import type { CallPrice, CallShape } from "./cost/estimator";
import { SignalCollector } from "./signals/collector";
import { coldReasonFor, estimateSwitch, priceCall } from "./cost/estimator";
import type { DecisionEstimate } from "./trace/schema";

/** Pi's stop reasons (pi-ai `StopReason`). Kept identical so index.ts fails to compile if Pi adds one. */
export type PiStopReason =
  "pending" | "stop" | "length" | "toolUse" | "error" | "aborted" | "deferred";

/** The parts of a finished assistant message the router records. Structural, so no Pi import. */
export interface AssistantResult {
  readonly provider: string;
  readonly model: string;
  readonly thinkingLevel?: string | undefined;
  readonly stopReason: PiStopReason;
  readonly errorMessage?: string | undefined;
  readonly usage: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly cacheWrite1h?: number | undefined;
    readonly reasoning?: number | undefined;
    readonly cost: {
      readonly input: number;
      readonly output: number;
      readonly cacheRead: number;
      readonly cacheWrite: number;
      readonly total: number;
    };
  };
}

export interface SessionDeps {
  readonly sink: TraceSink;
  /** Milliseconds since the epoch. Injected so tests control time. */
  readonly now: () => number;
  readonly defaultModel: ModelRef | null;
  /** Prices of the allowed models (policy/prices.yaml). Without them no estimate is written. */
  readonly prices?: {
    readonly allowed: readonly ModelRef[];
    readonly lookup: (model: ModelRef) => CallPrice | undefined;
  };
}

interface Pending {
  readonly seq: number;
  readonly startedAt: number;
  readonly input: RouteInput;
  readonly decision: Decision | null;
  readonly estimate: DecisionEstimate | null;
}

/** The last call that completed: what a warm cache can serve on the next one. */
interface LastCall {
  readonly model: ModelRef;
  readonly thinkingLevel: ThinkingLevel | null;
  /** All input tokens it sent: uncached + cache read + cache write. */
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/**
 * Per-session routing state. Pi gives the decision in route() and the provider's usage later in
 * message_end, so a decision stays pending until its answer arrives, then becomes ONE trace record.
 */
export class RouterSession {
  private seq = 0;
  private lastRequestStartedAt: number | null = null;
  private pending: Pending | null = null;
  private lastCall: LastCall | null = null;
  /** Fed by index.ts from Pi's tool and turn events. */
  readonly signals = new SignalCollector();
  private compactedSinceLastCall = false;

  constructor(
    readonly sessionId: string,
    private readonly deps: SessionDeps,
  ) {}

  /** Decide the model for one request. Throws when no decision is possible (recorded first). */
  async decide(
    input: Omit<RouteInput, "secondsSinceLastRequestStart" | "signals">,
  ): Promise<Decision> {
    await this.flushPending("no_response_observed", null);
    const startedAt = this.deps.now();
    const fullInput: RouteInput = {
      ...input,
      signals: this.signals.snapshot(),
      secondsSinceLastRequestStart:
        this.lastRequestStartedAt === null ? null : (startedAt - this.lastRequestStartedAt) / 1000,
    };
    this.lastRequestStartedAt = startedAt;
    this.seq += 1;
    const estimate = this.estimate(fullInput);
    this.compactedSinceLastCall = false;
    try {
      const decision = decideSkeleton(fullInput, this.deps.defaultModel);
      this.pending = { seq: this.seq, startedAt, input: fullInput, decision, estimate };
      return decision;
    } catch (error: unknown) {
      this.pending = { seq: this.seq, startedAt, input: fullInput, decision: null, estimate };
      await this.flushPending("route_failed", errorText(error));
      throw error;
    }
  }

  /** Pi compacted the session: the prompt prefix changed, so the cache is cold (SOURCES M17). */
  noteCompaction(): void {
    this.compactedSinceLastCall = true;
  }

  /** Prices the next call on the current model and on every other allowed model (BRIEF R3). */
  private estimate(input: RouteInput): DecisionEstimate | null {
    const prices = this.deps.prices;
    const last = this.lastCall;
    const current = last?.model ?? this.deps.defaultModel;
    if (prices === undefined || current === null) return null;
    const currentPrice = prices.lookup(current);
    if (currentPrice === undefined) return null;

    const prefixTokens = last?.inputTokens ?? 0;
    const context = input.contextTokens;
    const known = context !== null && context >= prefixTokens;
    const shape: CallShape = {
      prefixTokens,
      newInputTokens: context !== null && known ? context - prefixTokens : 0,
      expectedOutputTokens: last?.outputTokens ?? 0,
    };
    const state = {
      model: last?.model ?? null,
      secondsSinceLastRequestStart: last === null ? null : input.secondsSinceLastRequestStart,
      compactedSinceLastCall: this.compactedSinceLastCall,
      effortChanged:
        last !== null &&
        last.thinkingLevel !== null &&
        last.thinkingLevel !== input.requestedThinkingLevel,
    };
    const switches = prices.allowed
      .filter((model) => !sameModel(model, current))
      .flatMap((model) => {
        const target = prices.lookup(model);
        return target === undefined ? [] : [estimateSwitch(currentPrice, target, shape, state)];
      });
    return {
      current,
      shape,
      shapeSource: {
        prefixTokens: last === null ? "first_call" : "previous_call_input",
        newInputTokens: known ? "context_minus_prefix" : "unknown_counted_as_zero",
        expectedOutputTokens: last === null ? "first_call" : "previous_call_output",
      },
      stay: priceCall(currentPrice, shape, coldReasonFor(state, currentPrice)),
      switches,
    };
  }

  /** The decision could not be applied (e.g. model missing from Pi's catalog). */
  async routeFailed(error: unknown): Promise<void> {
    await this.flushPending("route_failed", errorText(error));
  }

  /** An assistant message finished: attach its usage to the pending decision. */
  async complete(result: AssistantResult): Promise<void> {
    const pending = this.pending;
    if (pending === null) return; // Not a request routed by us (another model is selected).
    this.pending = null;
    if (outcomeOf(result.stopReason) === "completed") {
      const usage = result.usage;
      this.lastCall = {
        model: { provider: result.provider, id: result.model },
        thinkingLevel: pending.decision?.thinkingLevel ?? null,
        inputTokens: usage.input + usage.cacheRead + usage.cacheWrite,
        outputTokens: usage.output,
      };
    }
    await this.deps.sink.write(
      this.record(pending, {
        outcome: outcomeOf(result.stopReason),
        error: result.errorMessage ?? null,
        dispatched: {
          provider: result.provider,
          model: result.model,
          thinkingLevel: result.thinkingLevel ?? null,
        },
        actual: toReportedUsage(result.usage),
      }),
    );
  }

  /** Record that the plugin is loaded in this session (proof for Harbor runs, BRIEF R9). */
  async pluginLoaded(
    info: Omit<PluginLoadedRecord, "type" | "schemaVersion" | "ts" | "sessionId">,
  ): Promise<void> {
    await this.deps.sink.write({
      type: "plugin_loaded",
      schemaVersion: TRACE_SCHEMA_VERSION,
      ts: new Date(this.deps.now()).toISOString(),
      sessionId: this.sessionId,
      ...info,
    });
  }

  /** Write any decision still waiting, e.g. at session shutdown. */
  async close(): Promise<void> {
    await this.flushPending("no_response_observed", null);
  }

  private async flushPending(outcome: DecisionOutcome, error: string | null): Promise<void> {
    const pending = this.pending;
    if (pending === null) return;
    this.pending = null;
    await this.deps.sink.write(
      this.record(pending, { outcome, error, dispatched: null, actual: null }),
    );
  }

  private record(
    pending: Pending,
    result: Pick<DecisionRecord, "outcome" | "error" | "dispatched" | "actual">,
  ): DecisionRecord {
    const { decision, input } = pending;
    const chosen =
      decision === null ? null : { ...decision.model, thinkingLevel: decision.thinkingLevel };
    const loses =
      chosen === null
        ? []
        : switchLosses(input.previous, { model: chosen, thinkingLevel: chosen.thinkingLevel });
    const now = this.deps.now();
    return {
      type: "decision",
      schemaVersion: TRACE_SCHEMA_VERSION,
      ts: new Date(pending.startedAt).toISOString(),
      sessionId: this.sessionId,
      seq: pending.seq,
      engine: { name: SKELETON_ENGINE_NAME, inputs: input, output: decision },
      policy: { rule: decision?.rule ?? null, outcome: "not_implemented" },
      previous: input.previous?.model ?? null,
      chosen,
      switched: loses.includes("prompt_cache"),
      loses,
      estimate: pending.estimate,
      requestDurationMs: result.dispatched === null ? null : now - pending.startedAt,
      ...result,
    };
  }
}

export function outcomeOf(stopReason: PiStopReason): DecisionOutcome {
  switch (stopReason) {
    case "stop":
    case "length":
    case "toolUse":
      return "completed";
    case "error":
      return "error";
    case "aborted":
      return "aborted";
    case "pending":
    case "deferred":
      return "incomplete";
  }
}

export function toReportedUsage(usage: AssistantResult["usage"]): ReportedUsage {
  return {
    uncachedInput: usage.input,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    cacheWrite1h: usage.cacheWrite1h ?? null,
    output: usage.output,
    reasoningSubsetOfOutput: usage.reasoning ?? null,
    piCatalogCostUsd: {
      input: usage.cost.input,
      output: usage.cost.output,
      cacheRead: usage.cost.cacheRead,
      cacheWrite: usage.cost.cacheWrite,
      total: usage.cost.total,
    },
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
