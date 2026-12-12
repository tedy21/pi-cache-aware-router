/**
 * Print the plain-words explanation of decision records: which model ran, why, and what staying
 * would have cost (src/trace/explain.ts).
 *
 *   npm run explain -- <trace.jsonl> [seq ...]     no seq: the first decision
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPolicy } from "../src/policy/load";
import { explainRecord } from "../src/trace/explain";
import type { TraceRecord } from "../src/trace/schema";

const [file, ...seqArgs] = process.argv.slice(2);
if (file === undefined) {
  process.stderr.write("usage: npm run explain -- <trace.jsonl> [seq ...]\n");
  process.exit(2);
}
const policy = loadPolicy(join(resolve(fileURLToPath(new URL("..", import.meta.url))), "policy"));
const decisions = readFileSync(file, "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line) as TraceRecord)
  .flatMap((record) => (record.type === "decision" ? [record] : []));
const wanted = seqArgs.length > 0 ? seqArgs.map(Number) : [1];
let missing = false;
for (const seq of wanted) {
  const record = decisions.find((d) => d.seq === seq);
  if (record === undefined) {
    process.stderr.write(
      `no decision #${String(seq)} in ${file} (1 to ${String(decisions.length)})\n`,
    );
    missing = true;
    continue;
  }
  process.stdout.write(`${explainRecord(record, policy)}\n\n`);
}
process.exit(missing ? 1 : 0);
