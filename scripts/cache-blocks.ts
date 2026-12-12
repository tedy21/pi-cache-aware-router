/**
 * Check finding F22 (NVIDIA reports cached tokens in whole blocks) on every committed run.
 *
 *   npm run cache:blocks
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkBlocks, NVIDIA_BLOCK } from "../src/results/cache-blocks";
import { parsePiSession } from "../src/results/compute";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sessions = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sessions(path);
      return name === "pi-session.jsonl" ? [path] : [];
    });

const sum = { calls: 0, wholeBlocks: 0, followUps: 0, exact: 0 };
const out = (s: string) => process.stdout.write(`${s}\n`);
out("| Run | NVIDIA calls | cacheRead a multiple of 2112 | Follow-up calls | Rule exact |");
out("|---|---|---|---|---|");
for (const file of sessions(join(repo, "runs"))) {
  const r = checkBlocks(parsePiSession(readFileSync(file, "utf8"), file), "nvidia", NVIDIA_BLOCK);
  if (r.calls === 0) continue;
  sum.calls += r.calls;
  sum.wholeBlocks += r.wholeBlocks;
  sum.followUps += r.followUps;
  sum.exact += r.exact;
  out(
    `| ${relative(repo, join(file, ".."))} | ${String(r.calls)} | ${String(r.wholeBlocks)} | ${String(r.followUps)} | ${String(r.exact)} |`,
  );
}
out(
  `| **All** | ${String(sum.calls)} | ${String(sum.wholeBlocks)} | ${String(sum.followUps)} | ${String(sum.exact)} |`,
);
