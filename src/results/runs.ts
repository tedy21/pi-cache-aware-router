/**
 * Run folders and RESULTS.md rendering (plan T28).
 *
 * Layout (written by scripts/collect-run.ts, one folder per Harbor attempt):
 *   runs/<tune|heldout>/<A|B|Best>/<task-id>/<stamp>/
 *     harbor-result.json     Harbor trial result (reward, agent start/finish, exception)
 *     pi-session.jsonl       Pi's session file: every LLM call with its usage
 *     copperline-traces/     decision records + receipt (Best only has calls in them)
 *     job.txt                Harbor job name, policy version, source trial folder
 *
 * Attempt rule (no re-running until it passes): a cell's result is its FIRST attempt in which Pi
 * reached the conversation (wrote its session file). Earlier attempts where it did not (setup
 * failure, missing key) are skipped and listed. Later attempts are listed and ignored.
 */
import type { CellSummary, Config, ConfigSummary, CostSplit } from "./compute";

/** Task ids from HELDOUT.md lines "<id>: https://…". */
export function heldoutIds(text: string): string[] {
  return [...text.matchAll(/^([A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+):\s+https:\/\//gm)].map(
    (m) => m[1] ?? "",
  );
}

export interface JobName {
  readonly purpose: "tune" | "heldout";
  readonly config: Config;
  readonly task: string;
  readonly policyVersion: string;
  readonly stamp: string;
}

/** Job names made by scripts/harbor-run.sh: <purpose>-<config>-<task>-p<version>-<stamp>. */
export function parseJobName(name: string): JobName | null {
  const m = /^(tune|heldout)-(A|B|Best)-(.+)-p(\d+\.\d+\.\d+)-(\d{8}T\d{6}Z)$/.exec(name);
  if (m === null) return null;
  return {
    purpose: m[1] as JobName["purpose"],
    config: m[2] as Config,
    task: m[3] ?? "",
    policyVersion: m[4] ?? "",
    stamp: m[5] ?? "",
  };
}

export interface Attempt {
  readonly stamp: string;
  readonly agentRan: boolean;
  readonly exception: string | null;
}

export interface AttemptChoice {
  readonly used: Attempt | null;
  readonly skippedBefore: readonly Attempt[];
  readonly ignoredAfter: readonly Attempt[];
}

export function chooseAttempt(attempts: readonly Attempt[]): AttemptChoice {
  const sorted = [...attempts].sort((a, b) => a.stamp.localeCompare(b.stamp));
  const index = sorted.findIndex((a) => a.agentRan);
  if (index === -1) return { used: null, skippedBefore: sorted, ignoredAfter: [] };
  return {
    used: sorted[index] ?? null,
    skippedBefore: sorted.slice(0, index),
    ignoredAfter: sorted.slice(index + 1),
  };
}

const usd = (v: number) => `$${v.toFixed(4)}`;
const split = (s: CostSplit | null) =>
  s === null
    ? "n/a (0 passed)"
    : `${usd(s.total)} (cached ${usd(s.cachedInput)} · uncached ${usd(s.uncachedInput)} · output ${usd(s.output)})`;
const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(1)}%`);
const sec = (v: number | null) => (v === null ? "n/a" : `${v.toFixed(1)} s`);

export interface ResultsInput {
  readonly heldout: readonly string[];
  readonly policyVersions: readonly string[];
  readonly pricesVersion: string;
  readonly configModels: Readonly<Record<Config, string>>;
  readonly configs: readonly ConfigSummary[];
  readonly cells: readonly (CellSummary & { readonly runDir: string })[];
  readonly attemptNotes: readonly string[];
}

const count = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? "" : "s"}`;

/**
 * What the tables do not say by themselves, computed from the same cells: which runs a provider
 * error cut short, and where Best did worse than A (FINAL rubric, Results integrity).
 */
export function readingNotes(input: ResultsInput): string[] {
  const lines: string[] = [];
  for (const c of input.configs) {
    const mine = input.cells.filter((x) => x.config === c.config);
    const cut = mine.filter((x) => x.endedByError !== null);
    const completed = mine.reduce((s, x) => s + x.completedCalls, 0);
    const idle = mine.filter((x) => x.completedCalls === 0);
    const crashed = mine.filter((x) => x.exception !== null);
    let text = `- **${c.config}:** ${count(completed, "completed LLM call")} over ${count(mine.length, "task")}.`;
    if (cut.length > 0) {
      text += ` ${count(cut.length, "run")} ended on a provider error (${cut.map((x) => `${x.task}: ${String(x.endedByError)}`).join("; ")}).`;
    }
    if (idle.length > 0) {
      text += ` In ${count(idle.length, "run")} no call completed, so the model did no work there: a failed task in such a run measures access to the provider, not the model.`;
    }
    if (crashed.length > 0) {
      text += ` ${count(crashed.length, "run")} raised an exception (${crashed.map((x) => `${x.task}: ${String(x.exception)}`).join("; ")}).`;
    }
    lines.push(text);
  }
  const a = input.configs.find((c) => c.config === "A");
  const best = input.configs.find((c) => c.config === "Best");
  if (a === undefined || best === undefined) return lines;
  lines.push("");
  lines.push("### Where Best did worse than A");
  lines.push("");
  const worse: string[] = [];
  const compare = (
    label: string,
    b: number | null,
    x: number | null,
    show: (v: number) => string,
    higherIsBetter = false,
  ) => {
    if (b === null || x === null) return;
    if (higherIsBetter ? b < x : b > x) worse.push(`- ${label}: Best ${show(b)}, A ${show(x)}.`);
  };
  compare("Tasks passed", best.passed, a.passed, String, true);
  compare("Reference cost, all tasks", best.reference.total, a.reference.total, usd);
  compare(
    "Reference cost per passed task",
    best.referencePerPass?.total ?? null,
    a.referencePerPass?.total ?? null,
    usd,
  );
  compare("Cache hit rate", best.cacheHitRate, a.cacheHitRate, pct, true);
  compare("Median latency per LLM call", best.medianLatencySec, a.medianLatencySec, sec);
  compare("Median wall-clock per task", best.medianWallClockSec, a.medianWallClockSec, sec);
  compare("Model switches", best.switches, a.switches, String);
  lines.push(...(worse.length > 0 ? worse : ["- On none of the figures above."]));
  const completedBy = (config: Config) =>
    input.cells.filter((c) => c.config === config).reduce((s, c) => s + c.completedCalls, 0);
  const aCut = input.cells.filter((c) => c.config === "A" && c.endedByError !== null).length;
  if (aCut > 0) {
    lines.push("");
    lines.push(
      `**These comparisons do not show which is better.** ${String(aCut)} of A's ${String(a.tasks)} runs ended on a provider error, after ${count(completedBy("A"), "completed call")} in all, against ${String(completedBy("Best"))} for Best. A's low cost and short wall-clock come from stopping early, and its pass count says nothing about what its model can do.`,
    );
  }
  for (const won of input.cells.filter((c) => c.config === "Best" && c.passed)) {
    for (const other of input.cells) {
      if (other.task !== won.task || other.passed || other.endedByError === null) continue;
      lines.push("");
      lines.push(
        `**Best's pass on ${won.task} is not a win over ${other.config}:** ${other.config}'s run there ended on a provider error (${other.endedByError}) after ${count(other.completedCalls, "completed call")}. Best used ${won.models.map((m) => `\`${m}\``).join(", ")} and made ${count(won.switches, "switch").replace(/switchs$/, "switches")} on that task.`,
      );
    }
  }
  return lines;
}

/** Deterministic: same run files → same bytes (no clock, no machine paths). */
export function renderResults(input: ResultsInput): string {
  const lines: string[] = [];
  lines.push("# RESULTS");
  lines.push("");
  lines.push(
    "_Generated by `npm run results` from the files under `runs/heldout/`. Do not edit by hand: change the runs and regenerate. `npm run results -- --check` fails if this file differs from what the run files give._",
  );
  lines.push("");
  lines.push(
    `Held-out tasks: ${String(input.heldout.length)} (HELDOUT.md). Policy version(s) in these runs: ${input.policyVersions.join(", ")}. Prices: \`policy/prices.yaml\` ${input.pricesVersion}.`,
  );
  lines.push("");
  lines.push(
    "| Config | Model | Passed | Paid per passed task | Reference cost per passed task | Cache hit rate | Median latency per LLM call | Median wall-clock per task | Switches |",
  );
  lines.push("|---|---|---|---|---|---|---|---|---|");
  for (const c of input.configs) {
    lines.push(
      `| ${c.config} | \`${input.configModels[c.config]}\` | ${String(c.passed)}/${String(c.tasks)} | ${split(c.paidPerPass)} | ${split(c.referencePerPass)} | ${pct(c.cacheHitRate)} | ${sec(c.medianLatencySec)} | ${sec(c.medianWallClockSec)} | ${String(c.switches)} |`,
    );
  }
  lines.push("");
  lines.push("Totals over all tasks (passed or not):");
  lines.push("");
  lines.push("| Config | Paid total | Reference total |");
  lines.push("|---|---|---|");
  for (const c of input.configs) {
    lines.push(`| ${c.config} | ${split(c.paid)} | ${split(c.reference)} |`);
  }
  lines.push("");
  lines.push("## How to read these figures");
  lines.push("");
  lines.push(...readingNotes(input));
  lines.push("");
  lines.push("## Per task");
  lines.push("");
  lines.push(
    "| Task | Config | Pass | Reward | Calls (errors) + sub-task calls | Input uncached / cache read / cache write / output tokens | Reference cost | Wall-clock | Switches | Models | Run files |",
  );
  lines.push("|---|---|---|---|---|---|---|---|---|---|---|");
  for (const c of input.cells) {
    const t = c.tokens;
    const reward = c.reward === null ? "none" : String(c.reward);
    const pass = c.passed ? "yes" : c.exception === null ? "no" : `no (${c.exception})`;
    lines.push(
      `| ${c.task} | ${c.config} | ${pass} | ${reward} | ${String(c.calls)} (${String(c.errorCalls)}) + ${String(c.subtaskCalls)} | ${String(t.uncachedInput)} / ${String(t.cacheRead)} / ${String(t.cacheWrite)} / ${String(t.output)} | ${usd(c.reference.total)} | ${sec(c.wallClockSec)} | ${String(c.switches)} | ${c.models.map((m) => `\`${m}\``).join(", ") || "none"} | [${c.runDir}](${c.runDir}) |`,
    );
  }
  lines.push("");
  lines.push("## How each figure is computed");
  lines.push("");
  lines.push(
    "- **Passed:** Harbor verifier reward ≥ 1 (`harbor-result.json`). A trial that raised an exception counts as not passed and the exception is shown.",
  );
  lines.push(
    "- **Calls, tokens:** every LLM call in Pi's session file (`pi-session.jsonl`), the same source for A, B and Best: assistant responses, sub-task usage entries (`pi.appendUsage`, Best only) and compaction summaries. A summary names no model, so it is priced as the model of the response before it (inferred: Pi summarizes with the session's model). Responses that never reached a provider (no usage) are counted as calls but have no tokens or cost.",
  );
  lines.push(
    "- **Paid:** $0 for models billed `free_tier` in prices.yaml, list price otherwise. **Reference:** list price for every call. Cached input = cache-read tokens; uncached input = input + cache-write tokens. Reference cost is what the same tokens would have cost, not money saved.",
  );
  lines.push(
    "- **Cost per passed task:** the configuration's total cost ÷ tasks passed (failed tasks' tokens are included in the total).",
  );
  lines.push("- **Cache hit rate:** cache-read tokens ÷ all input tokens.");
  lines.push(
    "- **Latency per LLM call:** session entry time (response ended) − `message.timestamp` (request started, pi-ai docs), completed calls only.",
  );
  lines.push("- **Wall-clock per task:** Harbor `agent_execution` finish − start.");
  lines.push(
    "- **Switches:** changes of physical model between consecutive responses, including a switch whose call the new provider refused. For Best this is the number of decision records with `switched: true`; they give the rule behind each one. The Models column lists only models that returned usage.",
  );
  lines.push(
    "- **Attempts:** a cell's result is its first attempt in which Pi reached the conversation (wrote its session file); earlier attempts where it did not (setup failure, missing key) are skipped and listed, later attempts are ignored (no re-running until a task passes).",
  );
  if (input.attemptNotes.length > 0) {
    lines.push("");
    lines.push("## Attempts skipped or ignored");
    lines.push("");
    for (const note of input.attemptNotes) lines.push(`- ${note}`);
  }
  lines.push("");
  return lines.join("\n");
}
