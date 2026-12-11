/**
 * Train the logistic engine (E-B) on decision traces.
 *
 *   npm run train:logistic -- [trace dir ...] [--dry-run]
 *     default trace dir: .sandbox/.router/traces
 *
 * Reads every *.jsonl, keeps decision records of schema >= 4, builds examples
 * (src/engines/train.ts), fits, and rewrites src/engines/logistic-weights.json. Refuses (exit 1,
 * weights untouched) when there is too little evidence. Use tuning traces only, never held-out ones.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWeights, WEIGHTS_URL } from "../src/engines/logistic";
import { examplesFromRecords, trainWeights } from "../src/engines/train";
import type { DecisionRecord } from "../src/trace/schema";

const HORIZON_TURNS = 2;
const say = (text: string) => process.stdout.write(`${text}\n`);
const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const dirs = args.filter((a) => !a.startsWith("--"));
const traceDirs = dirs.length > 0 ? dirs : [join(repo, ".sandbox", ".router", "traces")];

const records: DecisionRecord[] = [];
let files = 0;
for (const dir of traceDirs) {
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".jsonl"))) {
    files += 1;
    for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
      if (line.trim() === "") continue;
      const record = JSON.parse(line) as { type?: string; schemaVersion?: number };
      if (record.type === "decision" && (record.schemaVersion ?? 0) >= 4) {
        records.push(record as DecisionRecord);
      }
    }
  }
}

const examples = examplesFromRecords(records, HORIZON_TURNS);
const positives = examples.filter((e) => e.y === 1).length;
say(
  `${String(files)} trace files, ${String(records.length)} decision records (schema >= 4), ${String(examples.length)} examples (${String(positives)} with trouble in the next ${String(HORIZON_TURNS)} turns).`,
);

try {
  const trained = trainWeights({
    examples,
    previous: loadWeights(),
    traceFiles: files,
    horizonTurns: HORIZON_TURNS,
    date: new Date().toISOString().slice(0, 10),
  });
  say(JSON.stringify(trained, null, 2));
  if (dryRun) {
    say("--dry-run: weights file not changed.");
  } else {
    writeFileSync(WEIGHTS_URL, `${JSON.stringify(trained, null, 2)}\n`, "utf8");
    say(`Wrote ${fileURLToPath(WEIGHTS_URL)}. Commit it with the trace list it came from.`);
  }
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
