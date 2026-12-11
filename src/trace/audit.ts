/**
 * Trace audit: checks decision records against themselves and against the provider's reported
 * usage. Pure; scripts/audit-traces.ts reads the files and prints the report.
 *
 * Integrity ERRORS (the trace cannot be trusted as a record of what happened):
 * - a (sessionId, seq) pair appears twice, or a session's seq numbers have a gap;
 * - a COMPLETED call was answered by a different model than the router chose (the route did not
 *   take effect). On a failed call Pi may name the virtual model instead (F4): that is expected,
 *   reported as a note, not an error;
 * - a record's policy sha256 differs from the policy the audit is run with (prices may differ).
 *
 * Estimate vs actual (switch economics): for every completed call with an estimate, the option
 * actually taken (stay, or the switch to the chosen model) is compared with the usage the
 * provider reported, token by token and in reference USD.
 */
import type { CallEstimate } from "../cost/estimator";
import { referenceCostUsd } from "../cost/estimator";
import type { Policy } from "../policy/load";
import { priceOf, tierOf } from "../policy/load";
import { formatModel, sameModel } from "../types";
import type { DecisionRecord, PluginLoadedRecord, TraceRecord } from "./schema";

export interface DriftRow {
  readonly sessionId: string;
  readonly seq: number;
  readonly option: "stay" | "switch";
  readonly model: string;
  readonly estimated: {
    readonly cacheRead: number;
    readonly coldInput: number;
    readonly output: number;
    readonly usd: number;
  };
  readonly actual: {
    readonly cacheRead: number;
    readonly coldInput: number;
    readonly output: number;
    readonly usd: number;
  };
  /** (actual - estimated) / actual reference USD; null when actual is 0. */
  readonly usdError: number | null;
  readonly shapeSource: string;
}

export interface AuditReport {
  readonly sessions: number;
  readonly decisions: number;
  readonly outcomes: Readonly<Record<string, number>>;
  readonly switches: number;
  readonly errors: readonly string[];
  readonly notes: readonly string[];
  readonly drift: readonly DriftRow[];
}

export function auditTraces(records: readonly TraceRecord[], policy: Policy): AuditReport {
  const errors: string[] = [];
  const notes: string[] = [];
  const decisions = records.filter((r): r is DecisionRecord => r.type === "decision");
  const loaded = records.filter((r): r is PluginLoadedRecord => r.type === "plugin_loaded");

  for (const l of loaded) {
    if (l.policy.sha256 !== policy.sha256) {
      errors.push(
        `${l.sessionId}: ran under policy ${l.policy.version} sha256 ${l.policy.sha256.slice(0, 12)}…, audited with ${policy.version} sha256 ${policy.sha256.slice(0, 12)}…; re-run the audit with that policy`,
      );
    }
  }

  const bySession = new Map<string, DecisionRecord[]>();
  for (const d of decisions) bySession.set(d.sessionId, [...(bySession.get(d.sessionId) ?? []), d]);
  for (const [sessionId, list] of bySession) {
    const seqs = list.map((d) => d.seq).sort((a, b) => a - b);
    const seen = new Set<number>();
    for (const s of seqs) {
      if (seen.has(s)) errors.push(`${sessionId}: seq ${String(s)} recorded twice`);
      seen.add(s);
    }
    const max = seqs.at(-1) ?? 0;
    for (let s = 1; s <= max; s++) {
      if (!seen.has(s)) errors.push(`${sessionId}: seq ${String(s)} missing (a decision was lost)`);
    }
  }

  const outcomes: Record<string, number> = {};
  const drift: DriftRow[] = [];
  for (const d of decisions) {
    outcomes[d.outcome] = (outcomes[d.outcome] ?? 0) + 1;
    const where = `${d.sessionId} #${String(d.seq)}`;
    if (d.chosen !== null && d.dispatched !== null) {
      const dispatched = { provider: d.dispatched.provider, id: d.dispatched.model };
      if (!sameModel(dispatched, d.chosen)) {
        const text = `${where}: chose ${d.chosen.provider}/${d.chosen.id}, answered by ${formatModel(dispatched)} (outcome ${d.outcome})`;
        if (d.outcome === "completed") errors.push(`${text}: the route did not take effect`);
        else notes.push(`${text}: Pi names the virtual model when it rejects a route (F4)`);
      }
    }
    if (
      d.outcome === "completed" &&
      d.chosen !== null &&
      d.actual !== null &&
      d.estimate !== null
    ) {
      const chosen = { provider: d.chosen.provider, id: d.chosen.id };
      const stayed = sameModel(chosen, d.estimate.current);
      const option: CallEstimate | undefined = stayed
        ? d.estimate.stay
        : d.estimate.switches.find((s) => sameModel(s.switchTo.model, chosen))?.switchTo;
      if (option === undefined || tierOf(policy, chosen) === undefined) {
        notes.push(`${where}: no estimate for the chosen model ${formatModel(chosen)}`);
        continue;
      }
      const usage = {
        uncachedInput: d.actual.uncachedInput,
        cacheRead: d.actual.cacheRead,
        cacheWrite: d.actual.cacheWrite,
        output: d.actual.output,
      };
      const actualUsd = referenceCostUsd(priceOf(policy, chosen), usage);
      drift.push({
        sessionId: d.sessionId,
        seq: d.seq,
        option: stayed ? "stay" : "switch",
        model: formatModel(chosen),
        estimated: {
          cacheRead: option.tokens.cacheRead,
          coldInput: option.tokens.coldInput,
          output: option.tokens.output,
          usd: option.usd.total,
        },
        actual: {
          cacheRead: usage.cacheRead,
          coldInput: usage.uncachedInput + usage.cacheWrite,
          output: usage.output,
          usd: actualUsd,
        },
        usdError: actualUsd === 0 ? null : (actualUsd - option.usd.total) / actualUsd,
        shapeSource: `prefix:${d.estimate.shapeSource.prefixTokens}, new:${d.estimate.shapeSource.newInputTokens}, output:${d.estimate.shapeSource.expectedOutputTokens}`,
      });
    }
  }

  return {
    sessions: bySession.size,
    decisions: decisions.length,
    outcomes,
    switches: decisions.filter((d) => d.switched).length,
    errors,
    notes,
    drift,
  };
}

/** Markdown for the terminal and for docs/experiments. */
export function renderAudit(r: AuditReport): string {
  const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
  const errs = r.drift.map((d) => d.usdError).filter((x): x is number => x !== null);
  const median =
    errs.length === 0
      ? null
      : ([...errs].map(Math.abs).sort((a, b) => a - b)[Math.floor(errs.length / 2)] ?? null);
  const lines = [
    `Sessions ${String(r.sessions)}, decisions ${String(r.decisions)}, switches ${String(r.switches)}; outcomes ${JSON.stringify(r.outcomes)}`,
    `Integrity errors: ${String(r.errors.length)}`,
    ...r.errors.map((e) => `  ERROR ${e}`),
    `Notes: ${String(r.notes.length)}`,
    ...r.notes.map((n) => `  note ${n}`),
    `Estimate vs reported usage: ${String(r.drift.length)} completed calls with an estimate; median |error| ${pct(median)}`,
  ];
  if (r.drift.length > 0) {
    lines.push(
      "| session #seq | option | model | est read/cold/out | actual read/cold/out | est $ | actual $ | error | shape source |",
      "|---|---|---|---|---|---|---|---|---|",
      ...r.drift.map(
        (d) =>
          `| ${d.sessionId.slice(-8)} #${String(d.seq)} | ${d.option} | ${d.model} | ${String(d.estimated.cacheRead)}/${String(d.estimated.coldInput)}/${String(d.estimated.output)} | ${String(d.actual.cacheRead)}/${String(d.actual.coldInput)}/${String(d.actual.output)} | ${d.estimated.usd.toFixed(5)} | ${d.actual.usd.toFixed(5)} | ${pct(d.usdError)} | ${d.shapeSource} |`,
      ),
    );
  }
  return lines.join("\n");
}
