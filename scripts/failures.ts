/**
 * Generate FAILURES.md: every failure in our committed decision records, each PREDICTIONS.md Test
 * applied to them, and the Brier score (plan T29).
 *
 *   npm run failures              write FAILURES.md
 *   npm run failures -- --check   exit 1 if FAILURES.md differs from what the traces give
 *
 * Reads: traces/** and runs/** (*.jsonl decision traces, all schema versions), PREDICTIONS.md as
 * committed at tag `interim` (not the working copy), policy/ (floor folders and tiers), and
 * docs/failures-adjudication.json (written rulings for two-part Tests; optional) and
 * docs/failures-notes.md (hand-written failures that leave no decision record; optional).
 * Exits 1 when a two-part Test's part (a) matched and no ruling exists.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Adjudication, ScoredRecord } from "../src/failures/score";
import {
  SCOPE_FROM,
  SCOPE_TO,
  brierScore,
  evidenceStatus,
  groupFailures,
  reachedProvider,
  inScope,
  parsePredictions,
  scorePredictions,
} from "../src/failures/score";
import { loadPolicy, tierByName, tierOf } from "../src/policy/load";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const check = process.argv.includes("--check");
const fail = (s: string): never => {
  process.stderr.write(`failures: ${s}\n`);
  process.exit(1);
};

/** Copies of the held-out Best records (scripts/heldout-traces.ts); the originals are in runs/. */
const PUBLISHED = join(repo, "traces", "heldout");

function traceFiles(dir: string): string[] {
  if (!existsSync(dir) || dir === PUBLISHED) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return traceFiles(path);
      return name.endsWith(".jsonl") && name !== "pi-session.jsonl" ? [path] : [];
    });
}

const policy = loadPolicy(join(repo, "policy"));
const floorRule = policy.rules["FLOOR-SENSITIVE"];
const floor = {
  folders: floorRule.folders,
  minTierRank: tierByName(policy, floorRule.min_tier).rank,
};

interface RawRecord {
  type?: string;
  sessionId?: string;
  seq?: number;
  ts?: string;
  outcome?: string;
  error?: string | null;
  chosen?: { provider?: string; id?: string } | null;
  engine?: { inputs?: { signals?: { pathsTouched?: string[] } | null } | null } | null;
  actual?: {
    uncachedInput?: number;
    cacheRead?: number;
    cacheWrite?: number;
    output?: number;
  } | null;
}

/** Sessions where we caused the fault on purpose (traces/induced.json). */
const inducedFile = join(repo, "traces", "induced.json");
const induced = new Set(
  existsSync(inducedFile)
    ? (JSON.parse(readFileSync(inducedFile, "utf8")) as { sessionId: string }[]).map(
        (e) => e.sessionId,
      )
    : [],
);

const records: ScoredRecord[] = [];
const files = [...traceFiles(join(repo, "traces")), ...traceFiles(join(repo, "runs"))];
for (const file of files) {
  const rel = relative(repo, file);
  for (const [i, line] of readFileSync(file, "utf8").split("\n").entries()) {
    if (line.trim() === "") continue;
    let r: RawRecord;
    try {
      r = JSON.parse(line) as RawRecord;
    } catch {
      fail(`${rel}:${String(i + 1)} is not JSON`);
      continue;
    }
    if (r.type !== "decision") continue;
    const chosen = r.chosen ?? null;
    const provider = chosen?.provider ?? null;
    const model = chosen?.id ?? null;
    const tier =
      provider !== null && model !== null ? tierOf(policy, { provider, id: model }) : undefined;
    records.push({
      ref: `${rel}#seq=${String(r.seq ?? i)}`,
      sessionId: r.sessionId ?? rel,
      seq: r.seq ?? i,
      ts: r.ts ?? "",
      outcome: r.outcome ?? "unknown",
      error: r.error ?? null,
      chosenProvider: provider,
      chosenModel: model,
      chosenTierRank: tier?.rank ?? null,
      pathsTouched: r.engine?.inputs?.signals?.pathsTouched ?? [],
      cacheRead: r.actual?.cacheRead ?? null,
      tokens:
        r.actual === null || r.actual === undefined
          ? null
          : (r.actual.uncachedInput ?? 0) +
            (r.actual.cacheRead ?? 0) +
            (r.actual.cacheWrite ?? 0) +
            (r.actual.output ?? 0),
      induced: induced.has(r.sessionId ?? ""),
    });
  }
}

let interim: string;
try {
  interim = execFileSync("git", ["show", "interim:PREDICTIONS.md"], {
    cwd: repo,
    encoding: "utf8",
  });
} catch {
  interim = fail("cannot read PREDICTIONS.md at tag `interim`");
}
const probabilities = parsePredictions(interim);

const adjudicationFile = join(repo, "docs", "failures-adjudication.json");
const adjudications = existsSync(adjudicationFile)
  ? (JSON.parse(readFileSync(adjudicationFile, "utf8")) as Adjudication[])
  : [];

const scores = scorePredictions(records, probabilities, floor, adjudications);
const pending = scores.filter((s) => s.needsRuling);
if (pending.length > 0) {
  fail(
    `${pending.map((s) => s.id).join(", ")}: part (a) matched (${pending
      .flatMap((s) => s.matches.map((m) => m.ref))
      .join(", ")}); add a ruling on part (b) to docs/failures-adjudication.json`,
  );
}

const predictionFor = (ref: string) =>
  scores
    .filter((s) => s.matches.some((m) => m.ref === ref))
    .map((s) => (s.outcome === 1 ? s.id : `${s.id}: part (a) only, not counted`));

const scoped = records.filter(inScope);
const lines: string[] = [];
lines.push("# FAILURES");
lines.push("");
lines.push(
  "_Generated by `npm run failures` from the committed decision traces (`traces/`, `runs/`) and PREDICTIONS.md as committed at tag `interim`. Do not edit by hand. `npm run failures -- --check` fails if this file differs from what the traces give._",
);
lines.push("");
lines.push(
  `Decision records read: ${String(records.length)} from ${String(files.length)} trace files; in the prediction scope (${SCOPE_FROM} to ${SCOPE_TO}, UTC): ${String(scoped.length)}.`,
);
lines.push("");
lines.push("## Predictions scored");
lines.push("");
lines.push(
  "| Prediction | p (interim) | Happened | (p − outcome)² | Records that meet the Test | Note |",
);
lines.push("|---|---|---|---|---|---|");
for (const s of scores) {
  const refs = s.matches.length === 0 ? "none" : s.matches.map((m) => `\`${m.ref}\``).join(", ");
  lines.push(
    `| ${s.id} | ${s.p.toFixed(2)} | ${String(s.outcome)} | ${s.brier.toFixed(4)} | ${refs} | ${s.note} |`,
  );
}
lines.push("");
lines.push(
  `**Brier score: ${brierScore(scores).toFixed(4)}** (mean of (p − outcome)² over ${String(scores.length)} predictions; 0 is perfect, always answering 0.5 scores 0.25). Scope as committed at the interim: every in-scope record counts, induced ones included.`,
);
lines.push("");
const status = evidenceStatus(records);
const natural = scorePredictions(
  records.filter((r) => !r.induced),
  probabilities,
  floor,
  adjudications,
);
lines.push("**What this score rests on:**");
lines.push("");
lines.push(`- In-scope decision records: ${String(status.inScope)}.`);
lines.push(
  `- Records where a provider answered (a completed call, reported tokens, or an error from the provider itself; not "no credentials" or a network failure on our side): **${String(status.reachedProvider)}**.`,
);
lines.push(
  `- Records from faults we caused on purpose (\`traces/induced.json\`): ${String(status.induced)}. They cannot decide a prediction without a written ruling. Brier over the other records only: ${brierScore(natural).toFixed(4)}.`,
);
if (status.reachedProvider === 0) {
  lines.push(
    "- **No in-scope record reached a provider.** Every outcome of 0 above means the event had no chance to happen, not that it was avoided, so this score is not evidence of calibration yet.",
  );
}
lines.push("");
lines.push("## Every failure in the decision records");
lines.push("");
lines.push(
  "Grouped by error class (`src/policy/errors.ts`, applied to the recorded error text, so older records without `errorClass` are classed the same way).",
);
lines.push("");
lines.push(
  "| Class | Records | In scope | Reached a provider | Induced | Matches a prediction | Example error | Records |",
);
lines.push("|---|---|---|---|---|---|---|---|");
for (const g of groupFailures(records)) {
  const inScopeCount = g.records.filter(inScope).length;
  const matched = [...new Set(g.records.flatMap((r) => predictionFor(r.ref)))];
  const example = (g.records[0]?.error ?? "").replaceAll("|", "\\|").slice(0, 120);
  lines.push(
    `| ${g.errorClass} | ${String(g.records.length)} | ${String(inScopeCount)} | ${String(g.records.filter(reachedProvider).length)} | ${String(g.records.filter((r) => r.induced).length)} | ${matched.length === 0 ? "none" : matched.join(", ")} | ${example} | ${g.records.map((r) => `\`${r.ref}\``).join(", ")} |`,
  );
}
const notesFile = join(repo, "docs", "failures-notes.md");
if (existsSync(notesFile)) {
  lines.push("");
  lines.push(readFileSync(notesFile, "utf8").trimEnd());
}
lines.push("");
const text = lines.join("\n");

const target = join(repo, "FAILURES.md");
if (check) {
  const current = existsSync(target) ? readFileSync(target, "utf8") : "";
  if (current !== text) fail("FAILURES.md differs from the traces; run `npm run failures`");
  process.stdout.write("failures: FAILURES.md matches the traces\n");
} else {
  writeFileSync(target, text);
  process.stdout.write(
    `failures: wrote FAILURES.md (${String(records.length)} records, Brier ${brierScore(scores).toFixed(4)})\n`,
  );
}
