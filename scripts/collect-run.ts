/**
 * Copy one Harbor job (made by scripts/harbor-run.sh) into runs/ so it can be committed.
 *
 *   npm run collect -- jobs/<job-name> [more job dirs ...]
 *
 * Writes runs/<purpose>/<config>/<task>/<stamp>/ (see src/results/runs.ts). Refuses to:
 *   - overwrite an existing attempt folder;
 *   - copy anything that contains a key value from .env, or text shaped like a provider key
 *     (the agent has a bash tool and could print its environment). Nothing is written then.
 * The repository's absolute path is replaced with "<repo>" in every copied file.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJobName } from "../src/results/runs";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const out = (s: string) => process.stdout.write(`${s}\n`);
const fail = (s: string): never => {
  process.stderr.write(`collect: ${s}\n`);
  process.exit(1);
};

/** Values from .env (read here, never exported). Short values are skipped to avoid false hits. */
function secretValues(): string[] {
  const file = join(repo, ".env");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line) => /^\s*[A-Z0-9_]+\s*=\s*"?([^"\n]*)"?\s*$/.exec(line)?.[1]?.trim() ?? "")
    .filter((v) => v.length >= 12);
}

/** Shapes of the keys this project uses (Google AI Studio, OpenRouter, Anthropic, OpenAI). */
const KEY_SHAPES =
  /AIza[0-9A-Za-z_-]{30,}|sk-or-v1-[0-9a-f]{32,}|sk-ant-[0-9A-Za-z_-]{20,}|sk-proj-[0-9A-Za-z_-]{20,}|nvapi-[0-9A-Za-z_-]{30,}|AQ\.[0-9A-Za-z_-]{30,}/;

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

function collect(jobDir: string, secrets: readonly string[]): void {
  const jobName = basename(resolve(jobDir));
  const job = parseJobName(jobName);
  if (job === null) return fail(`${jobName}: not a scripts/harbor-run.sh job name`);
  const parsed = job;
  const trials = readdirSync(jobDir).filter((n) => statSync(join(jobDir, n)).isDirectory());
  if (trials.length !== 1)
    fail(`${jobName}: expected 1 trial folder, found ${String(trials.length)}`);
  const trial = join(jobDir, trials[0] ?? "");

  const dest = join(repo, "runs", parsed.purpose, parsed.config, parsed.task, parsed.stamp);
  if (existsSync(dest)) fail(`${dest} exists; attempts are never overwritten`);

  const resultFile = join(trial, "result.json");
  if (!existsSync(resultFile)) fail(`${jobName}: no result.json (trial not finished?)`);
  const sessionsDir = join(trial, "agent", "pi", "sessions");
  const sessions = existsSync(sessionsDir)
    ? readdirSync(sessionsDir).filter((n) => n.endsWith(".jsonl"))
    : [];
  if (sessions.length > 1)
    fail(`${jobName}: ${String(sessions.length)} Pi session files, expected 0 or 1`);
  const traces = join(trial, "agent", "copperline-traces");

  // mkdirSync returns the first folder it created: on refusal, remove from there, leaving no trace.
  const created = mkdirSync(dest, { recursive: true }) ?? dest;
  try {
    cpSync(resultFile, join(dest, "harbor-result.json"));
    if (sessions[0] !== undefined) {
      cpSync(join(sessionsDir, sessions[0]), join(dest, "pi-session.jsonl"));
    }
    if (existsSync(traces)) cpSync(traces, join(dest, "copperline-traces"), { recursive: true });
    writeFileSync(
      join(dest, "job.txt"),
      [
        `job: ${jobName}`,
        `trial: ${trials[0] ?? ""}`,
        `purpose: ${parsed.purpose}`,
        `config: ${parsed.config}`,
        `task: ${parsed.task}`,
        `policy: ${parsed.policyVersion}`,
        `pi_session: ${sessions[0] === undefined ? "none (Pi wrote no session file: it stopped before the conversation, e.g. setup failure or no key)" : "pi-session.jsonl"}`,
        "",
      ].join("\n"),
    );
    const repoUrl = `file://${repo.replaceAll(" ", "%20")}`;
    for (const file of filesUnder(dest)) {
      const text = readFileSync(file, "utf8");
      for (const secret of secrets) {
        if (text.includes(secret)) throw new Error(`${file} contains a value from .env`);
      }
      if (KEY_SHAPES.test(text)) throw new Error(`${file} contains text shaped like an API key`);
      const clean = text.replaceAll(repoUrl, "file://<repo>").replaceAll(repo, "<repo>");
      if (clean !== text) writeFileSync(file, clean);
    }
  } catch (error) {
    rmSync(created, { recursive: true, force: true });
    fail(`${jobName}: ${error instanceof Error ? error.message : String(error)}; nothing copied`);
  }
  out(`collected ${jobName} → ${dest.slice(repo.length + 1)}`);
}

const jobs = process.argv.slice(2);
if (jobs.length === 0) fail("usage: npm run collect -- jobs/<job-name> [...]");
const secrets = secretValues();
for (const jobDir of jobs) collect(jobDir, secrets);
