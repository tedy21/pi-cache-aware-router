/**
 * Publish the decision records of the held-out Best runs in traces/heldout/Best/<task>.jsonl, each
 * decision joined with its task's outcome (FINAL deliverable 6).
 *
 *   npm run traces:heldout              write the files
 *   npm run traces:heldout -- --check   exit 1 if they differ from what runs/ gives
 *
 * Uses the attempt RESULTS.md uses (first one in which Pi reached the conversation). The originals
 * in runs/heldout/Best/<task>/<stamp>/copperline-traces/ are never changed.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHarborResult } from "../src/results/compute";
import { chooseAttempt, heldoutIds } from "../src/results/runs";
import { withTaskOutcome } from "../src/trace/publish";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const check = process.argv.includes("--check");
const target = join(repo, "traces", "heldout", "Best");
const problems: string[] = [];
let written = 0;

for (const task of heldoutIds(readFileSync(join(repo, "HELDOUT.md"), "utf8"))) {
  const base = join(repo, "runs", "heldout", "Best", task);
  const attempts = existsSync(base) ? readdirSync(base) : [];
  const used = chooseAttempt(
    attempts.map((stamp) => ({
      stamp,
      agentRan: existsSync(join(base, stamp, "pi-session.jsonl")),
      exception: null,
    })),
  ).used;
  if (used === null) {
    problems.push(`${task}: no Best run`);
    continue;
  }
  const source = `runs/heldout/Best/${task}/${used.stamp}`;
  const traces = join(repo, source, "copperline-traces");
  const files = existsSync(traces)
    ? readdirSync(traces).filter((name) => name.endsWith(".jsonl"))
    : [];
  if (files.length !== 1) {
    problems.push(`${source}: ${String(files.length)} trace files, expected 1`);
    continue;
  }
  const result = join(repo, source, "harbor-result.json");
  const text = withTaskOutcome(
    readFileSync(join(traces, files[0] ?? ""), "utf8"),
    task,
    parseHarborResult(readFileSync(result, "utf8"), result),
    source,
  );
  const file = join(target, `${task}.jsonl`);
  if (check) {
    if (!existsSync(file) || readFileSync(file, "utf8") !== text) {
      problems.push(`${task}: traces/heldout/Best/${task}.jsonl differs from ${source}`);
    }
  } else {
    mkdirSync(target, { recursive: true });
    writeFileSync(file, text);
  }
  written += 1;
}

process.stdout.write(
  `traces:heldout: ${String(written)} task(s) ${check ? "checked" : "written"}\n`,
);
for (const p of problems) process.stderr.write(`  - ${p}\n`);
process.exit(problems.length > 0 ? 1 : 0);
