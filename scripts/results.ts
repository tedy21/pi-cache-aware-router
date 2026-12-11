/**
 * Generate RESULTS.md from runs/heldout/ (plan T28).
 *
 *   npm run results              write RESULTS.md
 *   npm run results -- --check   exit 1 if RESULTS.md differs from what the run files give
 *
 * Fails (exit 1, every problem listed, nothing written) when any HELDOUT.md id lacks a usable run
 * for any of A, B, Best, when a used run lacks its Pi session file, when a model has no price, or
 * when the held-out runs were made under more than one policy version (the policy is frozen, T26).
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPolicy } from "../src/policy/load";
import type { CellSummary, Config } from "../src/results/compute";
import {
  CONFIGS,
  RunFileError,
  parseHarborResult,
  parsePiSession,
  summarizeCell,
  summarizeConfig,
} from "../src/results/compute";
import type { Attempt } from "../src/results/runs";
import { chooseAttempt, heldoutIds, renderResults } from "../src/results/runs";
import { formatModel } from "../src/types";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const check = process.argv.includes("--check");
const policy = loadPolicy(join(repo, "policy"));
const heldout = heldoutIds(readFileSync(join(repo, "HELDOUT.md"), "utf8"));
const problems: string[] = [];
if (heldout.length === 0) problems.push("HELDOUT.md lists no task ids");

const configModels: Record<Config, string> = {
  A: formatModel(policy.offModel),
  B: formatModel(policy.tiers[0]?.models[0] ?? policy.offModel),
  Best: "copperline/auto",
};
const priceOf = (provider: string, model: string) => policy.prices.get(`${provider}/${model}`);

const cells: (CellSummary & { runDir: string })[] = [];
const notes: string[] = [];
const versions = new Set<string>();

for (const config of CONFIGS) {
  for (const task of heldout) {
    const cellDir = join(repo, "runs", "heldout", config, task);
    if (!existsSync(cellDir)) {
      problems.push(`missing: ${config} × ${task} (no runs/heldout/${config}/${task}/)`);
      continue;
    }
    const attempts: (Attempt & { dir: string })[] = readdirSync(cellDir)
      .filter((n) => statSync(join(cellDir, n)).isDirectory())
      .map((stamp) => {
        const dir = join(cellDir, stamp);
        const file = join(dir, "harbor-result.json");
        if (!existsSync(file))
          return { stamp, dir, agentRan: false, exception: "no harbor-result.json" };
        const r = parseHarborResult(readFileSync(file, "utf8"), file);
        // An attempt counts only if Pi reached the conversation (wrote its session file). Harbor's
        // agent can "run" while Pi exits before any call (no key, bad install): that is a setup
        // failure, skipped and listed like one, not a task result.
        const piRan = existsSync(join(dir, "pi-session.jsonl"));
        return {
          stamp,
          dir,
          agentRan: r.agentRan && piRan,
          exception: piRan
            ? r.exception
            : `${r.exception ?? "no exception"}; Pi wrote no session file`,
        };
      });
    const choice = chooseAttempt(attempts);
    for (const a of choice.skippedBefore) {
      notes.push(
        `${config} × ${task}: attempt ${a.stamp} skipped, Pi never reached the conversation (${a.exception ?? "no exception"})`,
      );
    }
    for (const a of choice.ignoredAfter) {
      notes.push(`${config} × ${task}: later attempt ${a.stamp} ignored (first run counts)`);
    }
    if (choice.used === null) {
      problems.push(`missing: ${config} × ${task} (no attempt in which the agent ran)`);
      continue;
    }
    const dir = join(cellDir, choice.used.stamp);
    const runDir = dir.slice(repo.length + 1);
    try {
      const sessionFile = join(dir, "pi-session.jsonl");
      if (!existsSync(sessionFile)) throw new RunFileError(`${runDir}: no pi-session.jsonl`);
      const harbor = parseHarborResult(
        readFileSync(join(dir, "harbor-result.json"), "utf8"),
        runDir,
      );
      const calls = parsePiSession(readFileSync(sessionFile, "utf8"), sessionFile);
      const jobFile = join(dir, "job.txt");
      const version = existsSync(jobFile)
        ? /^policy: (.+)$/m.exec(readFileSync(jobFile, "utf8"))?.[1]
        : undefined;
      if (version === undefined) throw new RunFileError(`${runDir}: job.txt has no policy version`);
      versions.add(version);
      cells.push({ ...summarizeCell(config, task, harbor, calls, priceOf), runDir });
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
}
if (versions.size > 1) {
  problems.push(
    `held-out runs used ${String(versions.size)} policy versions (${[...versions].join(", ")}); the policy must be frozen (T26)`,
  );
}

if (problems.length > 0) {
  process.stderr.write(`results: ${String(problems.length)} problem(s), RESULTS.md not written:\n`);
  for (const p of problems) process.stderr.write(`  - ${p}\n`);
  process.exit(1);
}

const text = renderResults({
  heldout,
  policyVersions: [...versions].sort(),
  pricesVersion: policy.pricesVersion,
  configModels,
  configs: CONFIGS.map((c) => summarizeConfig(c, cells)),
  cells,
  attemptNotes: notes,
});
const target = join(repo, "RESULTS.md");
if (check) {
  const current = existsSync(target) ? readFileSync(target, "utf8") : "";
  if (current !== text) {
    process.stderr.write("results: RESULTS.md differs from the run files; run `npm run results`\n");
    process.exit(1);
  }
  process.stdout.write("results: RESULTS.md matches the run files\n");
} else {
  writeFileSync(target, text);
  process.stdout.write(`results: wrote RESULTS.md (${String(cells.length)} cells)\n`);
}
