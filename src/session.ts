/**
 * Per-session routing state and the decision loop (no Pi imports; index.ts feeds it):
 *
 *   route() → signals snapshot + estimate → engine ADVISES (Engine) → policy DECIDES (decide)
 *          → one trace record when the answer arrives (message_end).
 *
 * One Pi session = one task: Harbor runs one task per session, so the task counters (switches,
 * turns since the last switch, reference cost) live for the session.
 */
import type { CallShape } from "./cost/estimator";
import { coldReasonFor, estimateSwitch, priceCall, referenceCostUsd } from "./cost/estimator";
import type { ColdReason } from "./cost/estimator";
import type { Advice, Engine, EngineInput } from "./engines/engine";
import type { PolicyDecision, PolicyInput, RouteMode } from "./policy/decide";
import { decide } from "./policy/decide";
import { classifyError } from "./policy/errors";
import type { ErrorClass } from "./policy/errors";
import { taskHints } from "./engines/hints";
import type { ChildResult } from "./subtask/run";
import type { SubtaskSpec } from "./subtask/spec";
import { ALL_TOOLS, READ_ONLY_TOOLS, renderSpec, specTokens, traceSpec } from "./subtask/spec";
import type { Policy } from "./policy/load";
import { priceOf, tierOf } from "./policy/load";
import type { Tracks } from "./policy/trackers";
import {
  isCoolingDown,
  isSkippedForSlowness,
  recordHealth,
  recordLatency,
} from "./policy/trackers";
import type { Receipt } from "./receipt";
import { buildReceipt } from "./receipt";
import { SignalCollector } from "./signals/collector";
import { switchLosses } from "./switch";
import type {
  DecisionEstimate,
  DecisionOutcome,
  DecisionRecord,
  PluginLoadedRecord,
  PolicyState,
  ReportedUsage,
  SubtaskRecord,
} from "./trace/schema";
import { TRACE_SCHEMA_VERSION } from "./trace/schema";
import type { TraceSink } from "./trace/writer";
import type { ModelRef, RouteInput, ThinkingLevel } from "./types";
import { formatModel, sameModel } from "./types";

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
  readonly policy: Policy;
  readonly engine: Engine;
}

/** Starts a sub-task's child process with the model the policy chose (src/subtask/run.ts in Pi). */
export type SubtaskRunner = (request: {
  readonly model: ModelRef;
  readonly thinkingLevel: ThinkingLevel;
  readonly prompt: string;
  readonly tools: readonly string[];
}) => Promise<ChildResult>;

/** What route() passes in; the session adds signals and timing. */
export type RouteRequestInput = Omit<RouteInput, "secondsSinceLastRequestStart" | "signals">;

interface Pending {
  readonly seq: number;
  readonly startedAt: number;
  readonly input: RouteInput;
  readonly advice: Advice | null;
  readonly engineError: string | null;
  readonly decision: PolicyDecision | null;
  readonly mode: RouteMode;
  readonly state: PolicyState;
  readonly estimate: DecisionEstimate | null;
}

/** The last call that completed: what a warm cache can serve on the next one. */
interface LastCall {
  readonly model: ModelRef;
  /** All input tokens it sent: uncached + cache read + cache write. */
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/**
 * Pi gives the decision in route() and the provider's usage later in message_end, so a decision
 * stays pending until its answer arrives, then becomes ONE trace record.
 */
export class RouterSession {
  private seq = 0;
  private lastRequestStartedAt: number | null = null;
  private pending: Pending | null = null;
  private lastCall: LastCall | null = null;
  /** Fed by index.ts from Pi's tool events (turn ends go through turnEnd()). */
  readonly signals = new SignalCollector();
  private compactedSinceLastCall = false;

  private routeMode: RouteMode = { kind: "auto" };
  private readonly decisions: DecisionRecord[] = [];
  private switches = 0;
  private turnsSinceLastSwitch: number | null = null;
  private referenceCost = 0;
  private health: Tracks = new Map();
  private latency: Tracks = new Map();
  private subtaskSeq = 0;

  constructor(
    readonly sessionId: string,
    private readonly deps: SessionDeps,
  ) {}

  /** The policy's start model: what the first call uses when nothing else applies. */
  /** `/route off|on|pin`: takes effect on the next call. */
  get mode(): RouteMode {
    return this.routeMode;
  }
  set mode(mode: RouteMode) {
    this.routeMode = mode;
  }

  get startModel(): ModelRef | null {
    return this.deps.policy.start.tier.models[0] ?? null;
  }

  /** Decide the model for one request. Throws when no decision is possible (recorded first). */
  async decide(request: RouteRequestInput): Promise<PolicyDecision> {
    await this.flushPending("no_response_observed", null);
    const { policy, engine } = this.deps;
    const startedAt = this.deps.now();
    const input: RouteInput = {
      ...request,
      signals: this.signals.snapshot(),
      secondsSinceLastRequestStart:
        this.lastRequestStartedAt === null ? null : (startedAt - this.lastRequestStartedAt) / 1000,
    };
    this.lastRequestStartedAt = startedAt;
    this.seq += 1;
    const { estimate, cacheCold } = this.estimate(input);
    this.compactedSinceLastCall = false;
    const state = this.policyState(input, cacheCold, startedAt);
    const mode = this.mode;

    // The engine only advises. If it throws, the policy decides without advice (and we record why).
    let advice: Advice | null = null;
    let engineError: string | null = null;
    try {
      advice = engine.recommend(engineInput(input, state));
    } catch (error: unknown) {
      engineError = errorText(error);
    }

    const base = { seq: this.seq, startedAt, input, advice, engineError, mode, state, estimate };
    try {
      const decision = decide(policy, this.policyInput(input, advice, state, estimate, startedAt));
      this.pending = { ...base, decision };
      this.countSwitch(input, decision);
      return decision;
    } catch (error: unknown) {
      // NoAllowedModelError (or a bug): fail the request loudly, never fall back silently.
      this.pending = { ...base, decision: null };
      await this.flushPending("route_failed", errorText(error));
      throw error;
    }
  }

  /**
   * Sub-task routing (plan T24): the same engine and policy pick the model for a FRESH context
   * built only from `spec`. It is decided like the first call of a new task (cache cold by
   * construction, so COLD-CACHE may follow the engine), under the parent's mode (OFF/PIN), floor
   * (parent's paths + the spec's files), ceiling (the parent task's reference cost) and model
   * health. The parent's context and cache are not touched, so it is never counted as a switch.
   * `run` starts the child (src/subtask/run.ts in Pi; a stub in tests). One `subtask` record.
   */
  async runSubtask(
    spec: SubtaskSpec,
    requestedThinkingLevel: ThinkingLevel,
    run: SubtaskRunner,
  ): Promise<{ readonly record: SubtaskRecord; readonly result: ChildResult | null }> {
    const { policy, engine } = this.deps;
    const startedAt = this.deps.now();
    this.subtaskSeq += 1;
    const prompt = renderSpec(spec);
    const hints = taskHints(`${spec.goal}\n${spec.deliverable}`);
    const parent = this.signals.snapshot();
    const input: RouteInput = {
      reason: "user",
      requestedThinkingLevel,
      previous: null,
      contextTokens: specTokens(prompt),
      contextTokensSource: "subtask_spec_chars",
      messageCount: 1,
      taskHints: hints,
      secondsSinceLastRequestStart: null,
      signals: {
        pathsTouched: [...new Set([...parent.pathsTouched, ...spec.files])],
        failedCommandsInARow: 0,
        turns: [],
        turnsTotal: 0,
      },
    };
    const state = this.policyState(input, "first_call", startedAt);
    let advice: Advice | null = null;
    let engineError: string | null = null;
    try {
      advice = engine.recommend(engineInput(input, state));
    } catch (error: unknown) {
      engineError = errorText(error);
    }
    const base = {
      type: "subtask" as const,
      schemaVersion: TRACE_SCHEMA_VERSION,
      ts: new Date(startedAt).toISOString(),
      sessionId: this.sessionId,
      subtaskSeq: this.subtaskSeq,
      parentSeq: this.seq,
      spec: traceSpec(spec, prompt),
      engine: { name: engine.name, taskHints: hints, output: advice, error: engineError },
      parentContextChanged: false as const,
    };

    let decision: PolicyDecision;
    try {
      decision = decide(policy, this.policyInput(input, advice, state, null, startedAt));
    } catch (error: unknown) {
      const record: SubtaskRecord = {
        ...base,
        policy: { rule: null, blockedBy: [], why: null, mode: this.mode, state },
        chosen: null,
        estimate: null,
        calls: 0,
        actual: null,
        referenceCostUsd: null,
        outcome: "route_failed",
        error: errorText(error),
        errorClass: null,
        durationMs: null,
        deliverableChars: 0,
      };
      await this.deps.sink.write(record);
      return { record, result: null };
    }

    const chosenPrice = priceOf(policy, decision.model);
    const estimate = priceCall(
      chosenPrice,
      { prefixTokens: 0, newInputTokens: specTokens(prompt), expectedOutputTokens: 0 },
      "first_call",
    );
    const result = await run({
      model: decision.model,
      thinkingLevel: decision.thinkingLevel,
      prompt,
      tools: spec.readOnly ? READ_ONLY_TOOLS : ALL_TOOLS,
    });

    let reference = 0;
    const sum = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
    const now = this.deps.now();
    for (const call of result.calls) {
      sum.input += call.usage.input;
      sum.output += call.usage.output;
      sum.cacheRead += call.usage.cacheRead;
      sum.cacheWrite += call.usage.cacheWrite;
      cost.input += call.usage.cost.input;
      cost.output += call.usage.cost.output;
      cost.cacheRead += call.usage.cost.cacheRead;
      cost.cacheWrite += call.usage.cost.cacheWrite;
      cost.total += call.usage.cost.total;
      const price = policy.prices.get(`${call.provider}/${call.model}`) ?? chosenPrice;
      reference += referenceCostUsd(price, {
        uncachedInput: call.usage.input,
        cacheRead: call.usage.cacheRead,
        cacheWrite: call.usage.cacheWrite,
        output: call.usage.output,
      });
      const callClass = call.stopReason === "error" ? classifyError(call.errorMessage) : null;
      this.health = recordHealth(policy, this.health, decision.model, callClass, now);
    }
    this.referenceCost += reference;

    const last = result.calls.at(-1);
    const outcome: SubtaskRecord["outcome"] =
      result.spawnError !== null
        ? "spawn_failed"
        : result.aborted
          ? "aborted"
          : last === undefined || last.stopReason === "error" || result.exitCode !== 0
            ? "error"
            : "completed";
    const error =
      outcome === "completed"
        ? null
        : (result.spawnError ??
          last?.errorMessage ??
          (result.stderrTail.trim() === ""
            ? `child exited with code ${String(result.exitCode)}`
            : result.stderrTail.trim().slice(-500)));
    const errorClass: ErrorClass | null =
      outcome === "error" || outcome === "spawn_failed" ? classifyError(error) : null;
    const record: SubtaskRecord = {
      ...base,
      policy: {
        rule: decision.rule,
        blockedBy: decision.blockedBy,
        why: decision.why,
        mode: this.mode,
        state,
      },
      chosen: { ...decision.model, thinkingLevel: decision.thinkingLevel },
      estimate,
      calls: result.calls.length,
      actual:
        result.calls.length === 0
          ? null
          : {
              uncachedInput: sum.input,
              cacheRead: sum.cacheRead,
              cacheWrite: sum.cacheWrite,
              cacheWrite1h: null,
              output: sum.output,
              reasoningSubsetOfOutput: null,
              piCatalogCostUsd: cost,
            },
      referenceCostUsd: result.calls.length === 0 ? null : reference,
      outcome,
      error,
      errorClass,
      durationMs: now - startedAt,
      deliverableChars: result.finalText.length,
    };
    await this.deps.sink.write(record);
    return { record, result };
  }

  /** turn_end: close the turn's signal summary and advance the cooldown clock. */
  turnEnd(): void {
    this.signals.turnEnd();
    if (this.turnsSinceLastSwitch !== null) this.turnsSinceLastSwitch += 1;
  }

  /** Pi compacted the session: the prompt prefix changed, so the cache is cold (SOURCES M17). */
  noteCompaction(): void {
    this.compactedSinceLastCall = true;
  }

  private countSwitch(input: RouteInput, decision: PolicyDecision): void {
    const previous = input.previous?.model;
    if (previous === undefined || sameModel(previous, decision.model)) return;
    this.switches += 1;
    this.turnsSinceLastSwitch = 0;
  }

  private policyState(input: RouteInput, cacheCold: ColdReason | null, nowMs: number): PolicyState {
    const policy = this.deps.policy;
    const previous = input.previous?.model;
    const allowed = policy.tiers.flatMap((t) => t.models);
    return {
      currentTier: previous === undefined ? null : (tierOf(policy, previous)?.name ?? null),
      cacheCold,
      task: {
        switches: this.switches,
        turnsSinceLastSwitch: this.turnsSinceLastSwitch,
        referenceCostUsd: this.referenceCost,
      },
      coolingDown: allowed.filter((m) => isCoolingDown(this.health, m, nowMs)).map(formatModel),
      slow: allowed.filter((m) => isSkippedForSlowness(this.latency, m, nowMs)).map(formatModel),
    };
  }

  private policyInput(
    input: RouteInput,
    advice: Advice | null,
    state: PolicyState,
    estimate: DecisionEstimate | null,
    nowMs: number,
  ): PolicyInput {
    return {
      reason: input.reason,
      requestedThinkingLevel: input.requestedThinkingLevel,
      previous: input.previous,
      recommendation: advice,
      mode: this.mode,
      pathsTouched: input.signals.pathsTouched,
      signals: {
        failedCommandsInARow: input.signals.failedCommandsInARow,
        turns: input.signals.turns,
      },
      task: state.task,
      cacheCold: state.cacheCold,
      estimateTo: (target) =>
        estimate?.switches.find((s) => sameModel(s.switchTo.model, target)) ?? null,
      isSlow: (model) => isSkippedForSlowness(this.latency, model, nowMs),
      isUnhealthy: (model) => isCoolingDown(this.health, model, nowMs),
    };
  }

  /**
   * Prices the next call on the current model and on every other allowed model (BRIEF R3), and
   * says whether the current model's cache is cold. "Current" = Pi's previous model, else the
   * start model.
   */
  private estimate(input: RouteInput): {
    estimate: DecisionEstimate | null;
    cacheCold: ColdReason | null;
  } {
    const policy = this.deps.policy;
    const last = this.lastCall;
    const current = input.previous?.model ?? this.startModel;
    const firstCall = input.previous === null;
    if (current === null || tierOf(policy, current) === undefined) {
      // Not an allowed model: the policy restarts from the start tier; nothing to price against.
      return { estimate: null, cacheCold: firstCall ? "first_call" : "model_changed" };
    }
    const currentPrice = priceOf(policy, current);

    const prefixTokens = last?.inputTokens ?? 0;
    const context = input.contextTokens;
    const known = context !== null && context >= prefixTokens;
    const shape: CallShape = {
      prefixTokens,
      newInputTokens: context !== null && known ? context - prefixTokens : 0,
      expectedOutputTokens: last?.outputTokens ?? 0,
    };
    const cacheState = {
      model: last?.model ?? null,
      secondsSinceLastRequestStart: last === null ? null : input.secondsSinceLastRequestStart,
      compactedSinceLastCall: this.compactedSinceLastCall,
      // The router picks the effort, and a stay keeps the previous effort (decide.ts), so the stay
      // price never includes an effort change. A decision that changes effort is still recorded
      // in `loses` as prompt_cache_possible.
      effortChanged: false,
    };
    const switches = policy.tiers
      .flatMap((t) => t.models)
      .filter((model) => !sameModel(model, current))
      .map((model) => estimateSwitch(currentPrice, priceOf(policy, model), shape, cacheState));
    const cacheCold = coldReasonFor(cacheState, currentPrice);
    return {
      cacheCold,
      estimate: {
        current,
        shape,
        shapeSource: {
          prefixTokens: last === null ? "first_call" : "previous_call_input",
          newInputTokens: !known
            ? "unknown_counted_as_zero"
            : input.contextTokensSource === "pi_estimate_tokens"
              ? "estimated_context_minus_prefix"
              : "context_minus_prefix",
          expectedOutputTokens: last === null ? "first_call" : "previous_call_output",
        },
        stay: priceCall(currentPrice, shape, cacheCold),
        switches,
      },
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
    const outcome = outcomeOf(result.stopReason);
    const errorClass = outcome === "error" ? classifyError(result.errorMessage) : null;
    const now = this.deps.now();
    const chosen = pending.decision?.model;
    if (chosen !== undefined) {
      const { policy } = this.deps;
      // FAILOVER counts provider errors; LATENCY-TARGET counts completed calls only.
      this.health = recordHealth(policy, this.health, chosen, errorClass, now);
      if (outcome === "completed") {
        this.latency = recordLatency(policy, this.latency, chosen, now - pending.startedAt, now);
      }
      if (tierOf(policy, chosen) !== undefined) {
        this.referenceCost += referenceCostUsd(priceOf(policy, chosen), {
          uncachedInput: result.usage.input,
          cacheRead: result.usage.cacheRead,
          cacheWrite: result.usage.cacheWrite,
          output: result.usage.output,
        });
      }
    }
    if (outcome === "completed") {
      const usage = result.usage;
      this.lastCall = {
        model: { provider: result.provider, id: result.model },
        inputTokens: usage.input + usage.cacheRead + usage.cacheWrite,
        outputTokens: usage.output,
      };
    }
    await this.writeDecision(
      this.record(pending, {
        outcome,
        error: result.errorMessage ?? null,
        errorClass,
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
    info: Omit<
      PluginLoadedRecord,
      "type" | "schemaVersion" | "ts" | "sessionId" | "engine" | "defaultModel" | "policy"
    >,
  ): Promise<void> {
    const policy = this.deps.policy;
    await this.deps.sink.write({
      type: "plugin_loaded",
      schemaVersion: TRACE_SCHEMA_VERSION,
      ts: new Date(this.deps.now()).toISOString(),
      sessionId: this.sessionId,
      ...info,
      engine: this.deps.engine.name,
      defaultModel: this.startModel,
      policy: {
        version: policy.version,
        pricesVersion: policy.pricesVersion,
        sha256: policy.sha256,
      },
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
    await this.writeDecision(
      this.record(pending, { outcome, error, errorClass: null, dispatched: null, actual: null }),
    );
  }

  /** Kept in memory too: `/route` and the receipt read them without re-reading the trace file. */
  private async writeDecision(record: DecisionRecord): Promise<void> {
    this.decisions.push(record);
    await this.deps.sink.write(record);
  }

  /** Decision records written so far in this task, oldest first. */
  get records(): readonly DecisionRecord[] {
    return this.decisions;
  }

  /** The receipt for this task so far (BRIEF R7). */
  receipt(): Receipt {
    return buildReceipt({
      sessionId: this.sessionId,
      policy: this.deps.policy,
      engine: this.deps.engine.name,
      mode: this.mode,
      records: this.decisions,
      nowMs: this.deps.now(),
    });
  }

  private record(
    pending: Pending,
    result: Pick<DecisionRecord, "outcome" | "error" | "errorClass" | "dispatched" | "actual">,
  ): DecisionRecord {
    const { decision, input } = pending;
    const chosen: { model: ModelRef; thinkingLevel: ThinkingLevel } | null =
      decision === null ? null : { model: decision.model, thinkingLevel: decision.thinkingLevel };
    const loses = chosen === null ? [] : switchLosses(input.previous, chosen);
    const now = this.deps.now();
    return {
      type: "decision",
      schemaVersion: TRACE_SCHEMA_VERSION,
      ts: new Date(pending.startedAt).toISOString(),
      sessionId: this.sessionId,
      seq: pending.seq,
      engine: {
        name: this.deps.engine.name,
        inputs: input,
        output: pending.advice,
        error: pending.engineError,
      },
      policy: {
        rule: decision?.rule ?? null,
        blockedBy: decision?.blockedBy ?? [],
        why: decision?.why ?? null,
        mode: pending.mode,
        state: pending.state,
      },
      previous: input.previous?.model ?? null,
      chosen: chosen === null ? null : { ...chosen.model, thinkingLevel: chosen.thinkingLevel },
      switched: loses.includes("prompt_cache"),
      loses,
      estimate: pending.estimate,
      requestDurationMs: result.dispatched === null ? null : now - pending.startedAt,
      ...result,
    };
  }
}

/** What the engine reads: route features, the current tier and the cache state. No paths. */
export function engineInput(input: RouteInput, state: PolicyState): EngineInput {
  return {
    reason: input.reason,
    requestedThinkingLevel: input.requestedThinkingLevel,
    currentTier: state.currentTier,
    contextTokens: input.contextTokens,
    signals: {
      failedCommandsInARow: input.signals.failedCommandsInARow,
      turns: input.signals.turns,
    },
    cacheCold: state.cacheCold,
    taskHints: input.taskHints,
  };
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
