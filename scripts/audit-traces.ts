/**
 * Audit decision traces: integrity errors, chosen vs dispatched, estimate vs reported usage.
 *
 *   npm run audit:traces -- [trace dir ...] [--policy <dir>] [--min-schema <n>]
 *     default trace dir: .sandbox/.router/traces   default policy: policy/
 *
 * Exit 1 when any integrity error is found. Prints a Markdown report (paste into docs/experiments).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPolicy } from "../src/policy/load";
import { auditTraces, renderAudit } from "../src/trace/audit";
import type { TraceRecord } from "../src/trace/schema";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const policyDir = flag("--policy") ?? join(repo, "policy");
const minSchema = Number(flag("--min-schema") ?? "3");
const flagValues = new Set([flag("--policy"), flag("--min-schema")]);
const dirs = args.filter((a) => !a.startsWith("--") && !flagValues.has(a));
const traceDirs = dirs.length > 0 ? dirs : [join(repo, ".sandbox", ".router", "traces")];

const records: TraceRecord[] = [];
let skipped = 0;
for (const dir of traceDirs) {
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".jsonl"))) {
    for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
      if (line.trim() === "") continue;
      const record = JSON.parse(line) as TraceRecord;
      if (record.schemaVersion >= minSchema) records.push(record);
      else skipped += 1;
    }
  }
}

const report = auditTraces(records, loadPolicy(policyDir));
process.stdout.write(
  `Traces: ${traceDirs.join(", ")} (schema >= ${String(minSchema)}; ${String(skipped)} older records skipped)\n${renderAudit(report)}\n`,
);
process.exit(report.errors.length > 0 ? 1 : 0);
