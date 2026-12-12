/**
 * RESULTS.md figures from committed run files (plan T28; BRIEF "Figures"). Pure functions: the
 * script reads files, this module computes, so every number can be re-derived in a test.
 *
 * Sources, the same for A, B and Best (in A and B the router is loaded but not selected, so its
 * decision traces hold no calls; Pi's session file holds every call in every configuration):
 *   - Pi session file (`pi-session.jsonl`): one `message` entry per assistant response with the
 *     physical provider/model, stopReason and usage. Latency = entry timestamp (written when the
 *     message ends) − message.timestamp ("Unix timestamp in milliseconds when the request started",
 *     pi-ai types.d.ts).
 *   - Harbor `harbor-result.json`: verifier reward (pass = reward ≥ 1), agent start/finish (wall
 *     clock), exception.
 * Prices: policy/prices.yaml. "Paid" = $0 for billing free_tier, else the list price; "reference" =
 * list price for every call.
 */
import { classifyError } from "../policy/errors";
import type { ErrorClass } from "../policy/errors";
import type { ModelPrice } from "../policy/load";

export const CONFIGS = ["A", "B", "Best"] as const;
export type Config = (typeof CONFIGS)[number];

export interface PiCall {
  /**
   * message = an assistant response in the main conversation; usage = a `usage` entry (sub-tasks
   * via pi.appendUsage); summary = compaction or branch-summary usage, which names no model, so it
   * is attributed to the model of the response before it (Pi summarizes with the session's model:
   * inferred, not documented).
   */
  readonly source: "message" | "usage" | "summary";
  readonly provider: string;
  readonly model: string;
  readonly stopReason: string;
  readonly uncachedInput: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly output: number;
  readonly latencyMs: number | null;
  /** Error class of a failed response (read from Pi's error text); null when it did not fail. */
  readonly errorClass: ErrorClass | null;
}

export class RunFileError extends Error {
  override readonly name = "RunFileError";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Every LLM call in a Pi session file, in order: responses, usage entries, summaries. */
export function parsePiSession(text: string, where: string): PiCall[] {
  const calls: PiCall[] = [];
  let lastProvider: string | null = null;
  let lastModel: string | null = null;
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  for (const [index, line] of lines.entries()) {
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      throw new RunFileError(`${where}:${String(index + 1)}: not JSON`);
    }
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as Record<string, unknown>;
    const usageOf = (u: unknown) => (u ?? {}) as Record<string, unknown>;
    if (e["type"] === "usage") {
      const usage = usageOf(e["usage"]);
      calls.push({
        source: "usage",
        provider: String(e["provider"]),
        model: String(e["model"]),
        stopReason: `usage:${String(e["kind"])}`,
        uncachedInput: num(usage["input"]),
        cacheRead: num(usage["cacheRead"]),
        cacheWrite: num(usage["cacheWrite"]),
        output: num(usage["output"]),
        latencyMs: null,
        errorClass: null,
      });
      continue;
    }
    if (
      (e["type"] === "compaction" || e["type"] === "branch_summary") &&
      e["usage"] !== undefined
    ) {
      if (lastProvider === null || lastModel === null) {
        throw new RunFileError(`${where}:${String(index + 1)}: summary usage before any response`);
      }
      const usage = usageOf(e["usage"]);
      calls.push({
        source: "summary",
        provider: lastProvider,
        model: lastModel,
        stopReason: e["type"],
        uncachedInput: num(usage["input"]),
        cacheRead: num(usage["cacheRead"]),
        cacheWrite: num(usage["cacheWrite"]),
        output: num(usage["output"]),
        latencyMs: null,
        errorClass: null,
      });
      continue;
    }
    if (e["type"] !== "message" || typeof e["message"] !== "object" || e["message"] === null)
      continue;
    const m = e["message"] as Record<string, unknown>;
    if (m["role"] !== "assistant") continue;
    const usage = usageOf(m["usage"]);
    const started = typeof m["timestamp"] === "number" ? m["timestamp"] : null;
    const ended = typeof e["timestamp"] === "string" ? Date.parse(e["timestamp"]) : NaN;
    const call: PiCall = {
      source: "message",
      provider: String(m["provider"]),
      model: String(m["model"]),
      stopReason: String(m["stopReason"]),
      uncachedInput: num(usage["input"]),
      cacheRead: num(usage["cacheRead"]),
      cacheWrite: num(usage["cacheWrite"]),
      output: num(usage["output"]),
      latencyMs: started !== null && Number.isFinite(ended) ? ended - started : null,
      errorClass:
        m["stopReason"] === "error"
          ? classifyError(typeof m["errorMessage"] === "string" ? m["errorMessage"] : null)
          : null,
    };
    calls.push(call);
    if (reachedProvider(call)) {
      lastProvider = call.provider;
      lastModel = call.model;
    }
  }
  return calls;
}

export interface HarborResult {
  readonly reward: number | null;
  readonly exception: string | null;
  readonly agentRan: boolean;
  readonly wallClockSec: number | null;
}

export function parseHarborResult(text: string, where: string): HarborResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new RunFileError(`${where}: not JSON`);
  }
  const r = raw as {
    verifier_result?: { rewards?: { reward?: unknown } } | null;
    exception_info?: { exception_type?: unknown } | null;
    agent_execution?: { started_at?: unknown; finished_at?: unknown } | null;
  };
  const reward = r.verifier_result?.rewards?.reward;
  const exec = r.agent_execution ?? null;
  const start = typeof exec?.started_at === "string" ? Date.parse(exec.started_at) : NaN;
  const end = typeof exec?.finished_at === "string" ? Date.parse(exec.finished_at) : NaN;
  const exceptionType = r.exception_info?.exception_type;
  return {
    reward: typeof reward === "number" ? reward : null,
    exception:
      r.exception_info === null || r.exception_info === undefined
        ? null
        : typeof exceptionType === "string"
          ? exceptionType
          : "unknown",
    agentRan: exec !== null && Number.isFinite(start),
    wallClockSec: Number.isFinite(start) && Number.isFinite(end) ? (end - start) / 1000 : null,
  };
}

export interface CostSplit {
  readonly cachedInput: number;
  readonly uncachedInput: number;
  readonly output: number;
  readonly total: number;
}

const ZERO: CostSplit = { cachedInput: 0, uncachedInput: 0, output: 0, total: 0 };

function add(a: CostSplit, b: CostSplit): CostSplit {
  return {
    cachedInput: a.cachedInput + b.cachedInput,
    uncachedInput: a.uncachedInput + b.uncachedInput,
    output: a.output + b.output,
    total: a.total + b.total,
  };
}

/** Uncached input = input + cache writes (a written prefix token is an input token not read from cache). */
function callCost(call: PiCall, price: ModelPrice): CostSplit {
  const cachedInput = (call.cacheRead * price.cache_read) / 1e6;
  const uncachedInput =
    (call.uncachedInput * price.input + call.cacheWrite * price.cache_write) / 1e6;
  const output = (call.output * price.output) / 1e6;
  return { cachedInput, uncachedInput, output, total: cachedInput + uncachedInput + output };
}

export type PriceLookup = (provider: string, model: string) => ModelPrice | undefined;

export interface CellSummary {
  readonly config: Config;
  readonly task: string;
  readonly passed: boolean;
  readonly reward: number | null;
  readonly exception: string | null;
  /** Assistant responses in the main conversation. */
  readonly calls: number;
  /** Usage entries (sub-task calls recorded with pi.appendUsage); tokens and cost are included. */
  readonly subtaskCalls: number;
  readonly errorCalls: number;
  /** Main-conversation responses that did not fail. 0 = the model never did any work on the task. */
  readonly completedCalls: number;
  /** Class of the error that ended the run (its last response failed); null otherwise. */
  readonly endedByError: ErrorClass | null;
  readonly tokens: {
    readonly uncachedInput: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly output: number;
  };
  readonly paid: CostSplit;
  readonly reference: CostSplit;
  readonly latenciesMs: readonly number[];
  readonly wallClockSec: number | null;
  /**
   * Physical model changes between consecutive responses, a refused one included (the switch was
   * made and the new provider answered with an error). Pi's own routing errors name the virtual
   * model and are skipped. Same count as `switched` in the decision records.
   */
  readonly switches: number;
  readonly models: readonly string[];
}

/** Responses that never reached a provider (Pi's own routing error) carry no usage and no price. */
function reachedProvider(call: PiCall): boolean {
  return call.uncachedInput + call.cacheRead + call.cacheWrite + call.output > 0;
}

export function summarizeCell(
  config: Config,
  task: string,
  harbor: HarborResult,
  calls: readonly PiCall[],
  priceOf: PriceLookup,
): CellSummary {
  let paid = ZERO;
  let reference = ZERO;
  const tokens = { uncachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const latencies: number[] = [];
  const models = new Set<string>();
  let switches = 0;
  let lastModel: string | null = null;
  for (const call of calls) {
    const key = `${call.provider}/${call.model}`;
    // Sub-task and summary usage is not a model change of the main conversation.
    if (call.source === "message" && call.provider !== "copperline") {
      if (lastModel !== null && lastModel !== key) switches += 1;
      lastModel = key;
    }
    if (!reachedProvider(call)) continue;
    const price = priceOf(call.provider, call.model);
    if (price === undefined) {
      throw new RunFileError(`${config}/${task}: no price row for ${key} (policy/prices.yaml)`);
    }
    models.add(key);
    tokens.uncachedInput += call.uncachedInput;
    tokens.cacheRead += call.cacheRead;
    tokens.cacheWrite += call.cacheWrite;
    tokens.output += call.output;
    const cost = callCost(call, price);
    reference = add(reference, cost);
    if (price.billing === "list_price") paid = add(paid, cost);
    if (call.stopReason !== "error" && call.stopReason !== "aborted" && call.latencyMs !== null) {
      latencies.push(call.latencyMs);
    }
  }
  return {
    config,
    task,
    passed: harbor.reward !== null && harbor.reward >= 1,
    reward: harbor.reward,
    exception: harbor.exception,
    calls: calls.filter((c) => c.source === "message").length,
    subtaskCalls: calls.filter((c) => c.source === "usage").length,
    errorCalls: calls.filter((c) => c.stopReason === "error").length,
    completedCalls: calls.filter(
      (c) => c.source === "message" && c.stopReason !== "error" && c.stopReason !== "aborted",
    ).length,
    endedByError: calls.filter((c) => c.source === "message").at(-1)?.errorClass ?? null,
    tokens,
    paid,
    reference,
    latenciesMs: latencies,
    wallClockSec: harbor.wallClockSec,
    switches,
    models: [...models].sort(),
  };
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? null)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export interface ConfigSummary {
  readonly config: Config;
  readonly tasks: number;
  readonly passed: number;
  readonly paid: CostSplit;
  readonly reference: CostSplit;
  /** Total cost ÷ tasks passed; null when nothing passed. */
  readonly paidPerPass: CostSplit | null;
  readonly referencePerPass: CostSplit | null;
  /** cacheRead ÷ all input tokens (uncached + cache read + cache write); null with no input. */
  readonly cacheHitRate: number | null;
  readonly medianLatencySec: number | null;
  readonly medianWallClockSec: number | null;
  readonly switches: number;
}

function perPass(split: CostSplit, passed: number): CostSplit | null {
  if (passed === 0) return null;
  return {
    cachedInput: split.cachedInput / passed,
    uncachedInput: split.uncachedInput / passed,
    output: split.output / passed,
    total: split.total / passed,
  };
}

export function summarizeConfig(config: Config, cells: readonly CellSummary[]): ConfigSummary {
  const mine = cells.filter((c) => c.config === config);
  const passed = mine.filter((c) => c.passed).length;
  const paid = mine.reduce((acc, c) => add(acc, c.paid), ZERO);
  const reference = mine.reduce((acc, c) => add(acc, c.reference), ZERO);
  const read = mine.reduce((s, c) => s + c.tokens.cacheRead, 0);
  const allInput = mine.reduce(
    (s, c) => s + c.tokens.uncachedInput + c.tokens.cacheRead + c.tokens.cacheWrite,
    0,
  );
  const latency = median(mine.flatMap((c) => c.latenciesMs));
  const wall = median(mine.flatMap((c) => (c.wallClockSec === null ? [] : [c.wallClockSec])));
  return {
    config,
    tasks: mine.length,
    passed,
    paid,
    reference,
    paidPerPass: perPass(paid, passed),
    referencePerPass: perPass(reference, passed),
    cacheHitRate: allInput === 0 ? null : read / allInput,
    medianLatencySec: latency === null ? null : latency / 1000,
    medianWallClockSec: wall,
    switches: mine.reduce((s, c) => s + c.switches, 0),
  };
}
