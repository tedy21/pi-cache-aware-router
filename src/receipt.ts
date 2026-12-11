/**
 * The per-task receipt (BRIEF R7): model mix, cost, cache hit rate, and an ESTIMATE of what the
 * same task would have cost pinned to configuration A's model. Built only from decision records,
 * so the same function works on a live session and on a trace file read back later.
 *
 * Two costs, never mixed (docs/ARCHITECTURE.md §3):
 * - actual: what Pi's catalog charged (free-tier calls cost $0);
 * - reference: the same tokens at the list prices in prices.yaml (an estimate of list cost).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CallUsage } from "./cost/estimator";
import { referenceCostUsd } from "./cost/estimator";
import type { RouteMode } from "./policy/decide";
import type { Policy } from "./policy/load";
import { priceOf, tierOf } from "./policy/load";
import type { DecisionRecord } from "./trace/schema";
import type { ModelRef } from "./types";
import { formatModel } from "./types";

export const RECEIPT_SCHEMA_VERSION = 1;

export type TokenCounts = CallUsage;

export interface ModelLine {
  readonly model: string;
  /** Tier in the policy, or null when the model is not allowed (then it has no reference price). */
  readonly tier: string | null;
  /** Calls the router sent to this model that reported usage. */
  readonly calls: number;
  readonly tokens: TokenCounts;
  /** cacheRead / all input tokens; null when there was no input. */
  readonly cacheHitRate: number | null;
  readonly actualCostUsd: number;
  readonly referenceCostUsd: number | null;
}

export interface Receipt {
  readonly type: "receipt";
  readonly schemaVersion: number;
  readonly sessionId: string;
  readonly ts: string;
  readonly policy: {
    readonly version: string;
    readonly pricesVersion: string;
    readonly sha256: string;
  };
  readonly engine: string;
  readonly modeAtEnd: RouteMode;
  readonly calls: {
    readonly decisions: number;
    readonly completed: number;
    readonly error: number;
    readonly aborted: number;
    readonly incomplete: number;
    readonly routeFailed: number;
    readonly noResponseObserved: number;
  };
  readonly switches: number;
  /** How often each policy rule decided. */
  readonly rules: Readonly<Record<string, number>>;
  readonly models: readonly ModelLine[];
  readonly totals: {
    readonly tokens: TokenCounts;
    readonly cacheHitRate: number | null;
    readonly actualCostUsd: number;
    /** Null if any call went to a model without a reference price. */
    readonly referenceCostUsd: number | null;
  };
  /** What the same tokens would cost at configuration A's list prices. An ESTIMATE, labelled. */
  readonly pinnedAEstimate: {
    readonly label: "estimate";
    readonly model: string;
    readonly referenceCostUsd: number;
    readonly method: string;
  };
}

const ZERO: TokenCounts = { uncachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 };

const PINNED_A_METHOD =
  "The token counts this task actually used, repriced at A's list prices. Not a measurement: " +
  "A would have written different answers, taken a different number of turns, and kept its " +
  "cache where the router switched. The measured comparison is the A runs in RESULTS.md.";

export function buildReceipt(args: {
  readonly sessionId: string;
  readonly policy: Policy;
  readonly engine: string;
  readonly mode: RouteMode;
  readonly records: readonly DecisionRecord[];
  readonly nowMs: number;
}): Receipt {
  const { policy, records } = args;
  const count = (outcome: DecisionRecord["outcome"]) =>
    records.filter((r) => r.outcome === outcome).length;

  const rules: Record<string, number> = {};
  for (const r of records) {
    if (r.policy.rule !== null) rules[r.policy.rule] = (rules[r.policy.rule] ?? 0) + 1;
  }

  const byModel = new Map<
    string,
    { ref: ModelRef; calls: number; tokens: TokenCounts; actual: number }
  >();
  for (const r of records) {
    if (r.actual === null || r.chosen === null) continue;
    const ref: ModelRef = { provider: r.chosen.provider, id: r.chosen.id };
    const key = formatModel(ref);
    const line = byModel.get(key) ?? { ref, calls: 0, tokens: ZERO, actual: 0 };
    byModel.set(key, {
      ref,
      calls: line.calls + 1,
      tokens: add(line.tokens, {
        uncachedInput: r.actual.uncachedInput,
        cacheRead: r.actual.cacheRead,
        cacheWrite: r.actual.cacheWrite,
        output: r.actual.output,
      }),
      actual: line.actual + r.actual.piCatalogCostUsd.total,
    });
  }

  const models: ModelLine[] = [...byModel.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, line]) => {
      const tier = tierOf(policy, line.ref);
      return {
        model: key,
        tier: tier?.name ?? null,
        calls: line.calls,
        tokens: line.tokens,
        cacheHitRate: hitRate(line.tokens),
        actualCostUsd: line.actual,
        referenceCostUsd:
          tier === undefined ? null : referenceCostUsd(priceOf(policy, line.ref), line.tokens),
      };
    });

  const tokens = models.reduce((sum, m) => add(sum, m.tokens), ZERO);
  const referenceTotal = models.some((m) => m.referenceCostUsd === null)
    ? null
    : models.reduce((sum, m) => sum + (m.referenceCostUsd ?? 0), 0);

  return {
    type: "receipt",
    schemaVersion: RECEIPT_SCHEMA_VERSION,
    sessionId: args.sessionId,
    ts: new Date(args.nowMs).toISOString(),
    policy: { version: policy.version, pricesVersion: policy.pricesVersion, sha256: policy.sha256 },
    engine: args.engine,
    modeAtEnd: args.mode,
    calls: {
      decisions: records.length,
      completed: count("completed"),
      error: count("error"),
      aborted: count("aborted"),
      incomplete: count("incomplete"),
      routeFailed: count("route_failed"),
      noResponseObserved: count("no_response_observed"),
    },
    switches: records.filter((r) => r.switched).length,
    rules,
    models,
    totals: {
      tokens,
      cacheHitRate: hitRate(tokens),
      actualCostUsd: models.reduce((sum, m) => sum + m.actualCostUsd, 0),
      referenceCostUsd: referenceTotal,
    },
    pinnedAEstimate: {
      label: "estimate",
      model: formatModel(policy.offModel),
      referenceCostUsd: referenceCostUsd(priceOf(policy, policy.offModel), tokens),
      method: PINNED_A_METHOD,
    },
  };
}

/** Plain words for the engineer (and for `/route receipt`). */
export function renderReceipt(r: Receipt): string {
  const usd = (x: number | null) => (x === null ? "n/a" : `$${x.toFixed(4)}`);
  const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
  const lines = [
    `Receipt for task ${r.sessionId} (policy ${r.policy.version}, prices ${r.policy.pricesVersion}, engine ${r.engine}, routing ${modeText(r.modeAtEnd)})`,
    `Calls: ${String(r.calls.decisions)} decisions, ${String(r.calls.completed)} completed, ${String(r.calls.error)} errors, ${String(r.calls.routeFailed)} route failures; ${String(r.switches)} model switches`,
    "Model mix:",
    ...(r.models.length === 0
      ? ["  (no call reported usage yet)"]
      : r.models.map(
          (m) =>
            `  ${m.model} [${m.tier ?? "not allowed"}]: ${String(m.calls)} calls, cache hit ${pct(m.cacheHitRate)}, actual ${usd(m.actualCostUsd)}, reference ${usd(m.referenceCostUsd)}`,
        )),
    `Total: cache hit ${pct(r.totals.cacheHitRate)}, actual ${usd(r.totals.actualCostUsd)}, reference ${usd(r.totals.referenceCostUsd)} (list prices ${r.policy.pricesVersion})`,
    `Pinned-A ESTIMATE (${r.pinnedAEstimate.model}): ${usd(r.pinnedAEstimate.referenceCostUsd)}. ${r.pinnedAEstimate.method}`,
    `Rules that decided: ${
      Object.entries(r.rules)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([rule, n]) => `${rule} x${String(n)}`)
        .join(", ") || "none"
    }`,
  ];
  return lines.join("\n");
}

export function modeText(mode: RouteMode): string {
  switch (mode.kind) {
    case "auto":
      return "on";
    case "off":
      return "off";
    case "pin":
      return `pinned to ${formatModel(mode.model)}`;
  }
}

/** Writes `<dir>/<sessionId>.receipt.json` and `.receipt.txt`; returns the JSON path. */
export async function writeReceipt(dir: string, receipt: Receipt): Promise<string> {
  await mkdir(dir, { recursive: true });
  const base = join(dir, `${receipt.sessionId}.receipt`);
  await writeFile(`${base}.json`, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  await writeFile(`${base}.txt`, `${renderReceipt(receipt)}\n`, "utf8");
  return `${base}.json`;
}

function add(a: TokenCounts, b: TokenCounts): TokenCounts {
  return {
    uncachedInput: a.uncachedInput + b.uncachedInput,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    output: a.output + b.output,
  };
}

function hitRate(t: TokenCounts): number | null {
  const input = t.uncachedInput + t.cacheRead + t.cacheWrite;
  return input === 0 ? null : t.cacheRead / input;
}
