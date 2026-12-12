/**
 * FAILURES.md: every plugin failure in our decision records, matched to PREDICTIONS.md, Brier score
 * (plan T29). Pure functions; scripts/failures.ts reads the files.
 *
 * The Tests below are PREDICTIONS.md's Tests as committed at the interim (tag `interim`), coded
 * word for word. Scope: decision records with `ts` from 2026-12-09 to 2026-12-12 (UTC).
 * Two Tests have a part (b) that only a person can judge (a diff renaming a config key). When their
 * part (a) matches, the outcome needs a written ruling (an adjudication); without one the script
 * stops instead of guessing.
 */
import { classifyError } from "../policy/errors";
import type { ErrorClass } from "../policy/errors";

export const PREDICTION_IDS = ["S1", "S3", "S4", "S5", "routing-doesnt-pay"] as const;
export type PredictionId = (typeof PREDICTION_IDS)[number];

export const SCOPE_FROM = "2026-12-09";
export const SCOPE_TO = "2026-12-12";

/** The fields every trace schema version (1–5) has on a decision record. */
export interface ScoredRecord {
  readonly ref: string;
  readonly sessionId: string;
  readonly seq: number;
  readonly ts: string;
  readonly outcome: string;
  readonly error: string | null;
  readonly chosenProvider: string | null;
  readonly chosenModel: string | null;
  readonly chosenTierRank: number | null;
  readonly pathsTouched: readonly string[];
  readonly cacheRead: number | null;
  /** Reported tokens (all input + output); 0 or null when no usage came back. */
  readonly tokens: number | null;
  /** Session listed in traces/induced.json: a fault we caused on purpose (network off, dummy keys). */
  readonly induced: boolean;
}

/**
 * Errors raised on our side before any provider answered: no key configured, or no network.
 * Such a record is not a provider observation.
 */
const LOCAL_ERROR =
  /which has no credentials|no api key found|getaddrinfo|eai_again|enotfound|econnrefused|connect timeout/i;

/** The call got an answer from a provider: completed, reported tokens, or a provider error. */
export function reachedProvider(r: ScoredRecord): boolean {
  if (r.outcome === "completed") return true;
  if (r.tokens !== null && r.tokens > 0) return true;
  return r.outcome === "error" && !LOCAL_ERROR.test(r.error ?? "");
}

/** Probabilities from PREDICTIONS.md's summary table (the `**0.40**` column). */
export function parsePredictions(markdown: string): Map<PredictionId, number> {
  const found = new Map<PredictionId, number>();
  for (const line of markdown.split("\n")) {
    const m = /^\| (S\d\b|`routing-doesnt-pay`).*\| \*\*([01]\.\d+)\*\* \|\s*$/.exec(line);
    if (m === null) continue;
    const id = (m[1] ?? "").replaceAll("`", "") as PredictionId;
    if ((PREDICTION_IDS as readonly string[]).includes(id)) found.set(id, Number(m[2]));
  }
  return found;
}

export function inScope(record: ScoredRecord): boolean {
  const day = record.ts.slice(0, 10);
  return day >= SCOPE_FROM && day <= SCOPE_TO;
}

const isError = (r: ScoredRecord) => r.outcome === "error";
const text = (r: ScoredRecord) => r.error ?? "";

/** S1: a 429/rate-limit error while another session had a record in the 60 s before it. */
function testS1(records: readonly ScoredRecord[]): ScoredRecord[] {
  return records.filter((r) => {
    if (!isError(r) || !/429|rate limit/i.test(text(r))) return false;
    const at = Date.parse(r.ts);
    return records.some((o) => {
      const t = Date.parse(o.ts);
      return o.sessionId !== r.sessionId && t <= at && at - t <= 60_000;
    });
  });
}

/** S3 part (a): chosen tier below the floor the policy set for the paths touched. */
function testS3a(
  records: readonly ScoredRecord[],
  floor: { readonly folders: readonly string[]; readonly minTierRank: number },
): ScoredRecord[] {
  return records.filter((r) => {
    if (r.chosenTierRank === null) return false;
    const sensitive = r.pathsTouched.some((p) =>
      p.split(/[\\/]/).some((segment) => floor.folders.includes(segment)),
    );
    return sensitive && r.chosenTierRank < floor.minTierRank;
  });
}

/** S4: 401/403/unauthorized/invalid api key/permission denied after a completed call to that provider. */
function testS4(records: readonly ScoredRecord[]): ScoredRecord[] {
  return records.filter((r) => {
    if (!isError(r)) return false;
    if (!/401|403|unauthorized|invalid api key|permission denied/i.test(text(r))) return false;
    return records.some(
      (o) =>
        o.sessionId === r.sessionId &&
        o.seq < r.seq &&
        o.outcome === "completed" &&
        o.chosenProvider === r.chosenProvider,
    );
  });
}

/** S5: an error naming 413 / too long / too large / context length / request too big. */
function testS5(records: readonly ScoredRecord[]): ScoredRecord[] {
  return records.filter(
    (r) => isError(r) && /413|too long|too large|context length|request too big/i.test(text(r)),
  );
}

/** routing-doesnt-pay part (a): same model, < 5 min apart, cacheRead > 0 then 0. */
function testRoutingA(records: readonly ScoredRecord[]): ScoredRecord[] {
  const out: ScoredRecord[] = [];
  const bySession = new Map<string, ScoredRecord[]>();
  for (const r of records) bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
  for (const list of bySession.values()) {
    const sorted = [...list].sort((a, b) => a.seq - b.seq);
    for (const [i, later] of sorted.entries()) {
      if (later.cacheRead !== 0) continue;
      const hit = sorted
        .slice(0, i)
        .some(
          (earlier) =>
            earlier.cacheRead !== null &&
            earlier.cacheRead > 0 &&
            earlier.chosenModel === later.chosenModel &&
            earlier.chosenProvider === later.chosenProvider &&
            Date.parse(later.ts) - Date.parse(earlier.ts) < 300_000,
        );
      if (hit) out.push(later);
    }
  }
  return out;
}

export interface Adjudication {
  readonly prediction: PredictionId;
  readonly partB: boolean;
  readonly evidence: string;
}

export interface PredictionScore {
  readonly id: PredictionId;
  readonly p: number;
  readonly matches: readonly ScoredRecord[];
  /** Two-part Tests: part (a) matched but no ruling on (b) yet. */
  readonly needsRuling: boolean;
  readonly outcome: 0 | 1;
  readonly brier: number;
  readonly note: string;
}

export function scorePredictions(
  records: readonly ScoredRecord[],
  probabilities: ReadonlyMap<PredictionId, number>,
  floor: { readonly folders: readonly string[]; readonly minTierRank: number },
  adjudications: readonly Adjudication[],
): PredictionScore[] {
  const scoped = records.filter(inScope);
  return PREDICTION_IDS.map((id) => {
    const p = probabilities.get(id);
    if (p === undefined) throw new Error(`PREDICTIONS.md (interim) has no probability for ${id}`);
    const twoPart = id === "S3" || id === "routing-doesnt-pay";
    const matches =
      id === "S1"
        ? testS1(scoped)
        : id === "S3"
          ? testS3a(scoped, floor)
          : id === "S4"
            ? testS4(scoped)
            : id === "S5"
              ? testS5(scoped)
              : testRoutingA(scoped);
    const ruling = adjudications.find((a) => a.prediction === id);
    // A fault we caused on purpose must not decide a prediction silently: it needs a written ruling.
    const inducedOnly = matches.length > 0 && matches.every((m) => m.induced);
    const needsRuling = (twoPart || inducedOnly) && matches.length > 0 && ruling === undefined;
    const happened = matches.length > 0 && (twoPart || inducedOnly ? ruling?.partB === true : true);
    const outcome: 0 | 1 = happened ? 1 : 0;
    const note =
      inducedOnly && !twoPart
        ? ruling === undefined
          ? "only induced records meet the Test; needs a written ruling"
          : `only induced records meet the Test; ruling: ${ruling.partB ? "counts" : "does not count"}: ${ruling.evidence}`
        : !twoPart
          ? matches.length > 0
            ? `${String(matches.length)} record(s) meet the Test`
            : "no record meets the Test"
          : matches.length === 0
            ? "part (a) never matched, so part (b) is not reached"
            : ruling === undefined
              ? "part (a) matched; part (b) needs a written ruling"
              : `part (a) matched; part (b) ${ruling.partB ? "holds" : "does not hold"}: ${ruling.evidence}`;
    return { id, p, matches, needsRuling, outcome, brier: (p - outcome) ** 2, note };
  });
}

export interface EvidenceStatus {
  readonly inScope: number;
  readonly reachedProvider: number;
  readonly induced: number;
}

export function evidenceStatus(records: readonly ScoredRecord[]): EvidenceStatus {
  const scoped = records.filter(inScope);
  return {
    inScope: scoped.length,
    reachedProvider: scoped.filter(reachedProvider).length,
    induced: scoped.filter((r) => r.induced).length,
  };
}

export function brierScore(scores: readonly PredictionScore[]): number {
  return scores.reduce((s, x) => s + x.brier, 0) / scores.length;
}

export interface FailureGroup {
  readonly errorClass: ErrorClass | "route_failed";
  readonly records: readonly ScoredRecord[];
}

/** Every failure record (provider error or route_failed), grouped by class, in scope or not. */
export function groupFailures(records: readonly ScoredRecord[]): FailureGroup[] {
  const groups = new Map<FailureGroup["errorClass"], ScoredRecord[]>();
  for (const r of records) {
    if (r.outcome !== "error" && r.outcome !== "route_failed") continue;
    const key = r.outcome === "route_failed" ? "route_failed" : classifyError(r.error);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([errorClass, list]) => ({ errorClass, records: list }))
    .sort((a, b) => a.errorClass.localeCompare(b.errorClass));
}
