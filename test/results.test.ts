/**
 * RESULTS.md arithmetic (plan T28). All inputs here are SYNTHETIC (hand-written session lines and
 * Harbor results in the shapes Pi 1.8.0 and Harbor 0.28.0 write); they test the arithmetic, they
 * are not results. The only real file read is HELDOUT.md.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ModelPrice } from "../src/policy/load";
import {
  RunFileError,
  median,
  parseHarborResult,
  parsePiSession,
  summarizeCell,
  summarizeConfig,
} from "../src/results/compute";
import {
  chooseAttempt,
  heldoutIds,
  parseJobName,
  readingNotes,
  renderResults,
} from "../src/results/runs";

const ROOT = join(import.meta.dirname, "..");

function price(
  billing: ModelPrice["billing"],
  input: number,
  output: number,
  read: number,
): ModelPrice {
  return {
    model: { provider: "p", id: "m" },
    billing,
    input,
    output,
    cache_read: read,
    cache_write: input,
    cache_ttl_seconds: 300,
    context_window: 1_000_000,
    checked: "2026-12-09",
    source: "https://example.com",
    evidence: {
      input: "doc",
      output: "doc",
      cache_read: "doc",
      cache_write: "assume",
      cache_ttl_seconds: "doc",
    },
  };
}
const PRICES: Record<string, ModelPrice> = {
  "google/hydrogen": price("free_tier", 1.5, 7.5, 0.075),
  "openrouter/lightning": price("free_tier", 0.1, 0.4, 0.01),
  "anthropic/paid": price("list_price", 2, 10, 0.2),
};
const priceOf = (p: string, m: string) => PRICES[`${p}/${m}`];

function line(
  provider: string,
  model: string,
  startMs: number,
  endMs: number,
  usage: Partial<Record<"input" | "output" | "cacheRead" | "cacheWrite", number>>,
  stopReason = "toolUse",
): string {
  return JSON.stringify({
    type: "message",
    timestamp: new Date(endMs).toISOString(),
    message: {
      role: "assistant",
      provider,
      model,
      stopReason,
      timestamp: startMs,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...usage },
    },
  });
}

const SESSION = [
  JSON.stringify({ type: "session", id: "s" }),
  JSON.stringify({
    type: "message",
    timestamp: "2026-12-12T00:00:00.000Z",
    message: { role: "user", content: "x" },
  }),
  line("openrouter", "lightning", 0, 2_000, { input: 30_000, output: 500 }),
  line("openrouter", "lightning", 3_000, 4_000, { input: 1_000, cacheRead: 30_000, output: 200 }),
  line("google", "hydrogen", 5_000, 9_000, { input: 31_000, output: 800 }),
  line("copperline", "auto", 10_000, 10_001, {}, "error"),
].join("\n");

const PASS = parseHarborResult(
  JSON.stringify({
    verifier_result: { rewards: { reward: 1 } },
    exception_info: null,
    agent_execution: { started_at: "2026-12-12T00:00:00Z", finished_at: "2026-12-12T00:10:00Z" },
  }),
  "pass",
);

describe("parsing run files", () => {
  it("reads assistant responses only, with latency = entry time − request start", () => {
    const calls = parsePiSession(SESSION, "s");
    expect(calls).toHaveLength(4);
    expect(calls.map((c) => c.latencyMs)).toEqual([2_000, 1_000, 4_000, 1]);
    expect(calls[1]).toMatchObject({ uncachedInput: 1_000, cacheRead: 30_000, output: 200 });
  });

  it("a broken line is an error, not a skipped call", () => {
    expect(() => parsePiSession("{not json", "s")).toThrow(RunFileError);
  });

  it("Harbor: reward, wall-clock, exception, and whether the agent ran", () => {
    expect(PASS).toEqual({ reward: 1, exception: null, agentRan: true, wallClockSec: 600 });
    const setupFailed = parseHarborResult(
      JSON.stringify({
        verifier_result: null,
        exception_info: { exception_type: "AgentSetupTimeoutError" },
        agent_execution: null,
      }),
      "x",
    );
    expect(setupFailed).toEqual({
      reward: null,
      exception: "AgentSetupTimeoutError",
      agentRan: false,
      wallClockSec: null,
    });
  });
});

describe("usage and summary entries (sub-tasks, compaction)", () => {
  const withExtras = [
    line("openrouter", "lightning", 0, 1_000, { input: 10_000, output: 100 }),
    JSON.stringify({
      type: "usage",
      kind: "subagent",
      provider: "google",
      model: "hydrogen",
      usage: { input: 2_000, output: 50, cacheRead: 0, cacheWrite: 0 },
    }),
    JSON.stringify({
      type: "compaction",
      summary: "s",
      usage: { input: 9_000, output: 400, cacheRead: 0, cacheWrite: 0 },
    }),
    line("openrouter", "lightning", 2_000, 3_000, { input: 500, output: 10 }),
  ].join("\n");

  it("counts sub-task usage and the compaction summary as calls with tokens", () => {
    const calls = parsePiSession(withExtras, "s");
    expect(calls.map((c) => c.source)).toEqual(["message", "usage", "summary", "message"]);
    expect(calls[2]).toMatchObject({
      provider: "openrouter",
      model: "lightning",
      uncachedInput: 9_000,
    });
  });

  it("sub-task usage is priced and counted, but is not a switch of the main conversation", () => {
    const cell = summarizeCell("Best", "t", PASS, parsePiSession(withExtras, "s"), priceOf);
    expect(cell).toMatchObject({ calls: 2, subtaskCalls: 1, switches: 0 });
    expect(cell.tokens.uncachedInput).toBe(21_500);
    expect(cell.models).toEqual(["google/hydrogen", "openrouter/lightning"]);
  });

  it("a summary before any response cannot be attributed: error, not a guess", () => {
    expect(() =>
      parsePiSession(JSON.stringify({ type: "compaction", usage: { input: 1 } }), "s"),
    ).toThrow(RunFileError);
  });
});

describe("one cell", () => {
  const cell = summarizeCell("Best", "t1", PASS, parsePiSession(SESSION, "s"), priceOf);

  it("tokens, switches and models come from responses that reached a provider", () => {
    expect(cell.tokens).toEqual({
      uncachedInput: 62_000,
      cacheRead: 30_000,
      cacheWrite: 0,
      output: 1_500,
    });
    expect(cell.switches).toBe(1);
    expect(cell.models).toEqual(["google/hydrogen", "openrouter/lightning"]);
    expect(cell.calls).toBe(4);
    expect(cell.errorCalls).toBe(1);
  });

  it("a switch whose call was refused still counts; Pi's own routing error does not", () => {
    const refused = [
      line("openrouter", "lightning", 0, 1, { input: 10 }),
      line("google", "hydrogen", 2, 3, {}, "error"),
      line("copperline", "auto", 4, 5, {}, "error"),
    ].join("\n");
    const c = summarizeCell("Best", "t", PASS, parsePiSession(refused, "s"), priceOf);
    expect(c.switches).toBe(1);
    expect(c.models).toEqual(["openrouter/lightning"]);
  });

  it("reference cost split by hand; free-tier calls are paid $0", () => {
    // lightning: uncached (30000+1000)*0.1 = 3100, cached 30000*0.01 = 300, output 700*0.4 = 280
    // hydrogen:  uncached 31000*1.5 = 46500, output 800*7.5 = 6000   (all ÷ 1e6)
    expect(cell.reference.uncachedInput).toBeCloseTo(0.0496, 10);
    expect(cell.reference.cachedInput).toBeCloseTo(0.0003, 10);
    expect(cell.reference.output).toBeCloseTo(0.00628, 10);
    expect(cell.reference.total).toBeCloseTo(0.05618, 10);
    expect(cell.paid.total).toBe(0);
  });

  it("latency counts completed calls only", () => {
    expect(cell.latenciesMs).toEqual([2_000, 1_000, 4_000]);
  });

  it("a model without a price row stops the script (no silent $0)", () => {
    const calls = parsePiSession(line("x", "unknown", 0, 1, { input: 5 }), "s");
    expect(() => summarizeCell("A", "t", PASS, calls, priceOf)).toThrow(/no price row/);
  });

  it("a list_price model is paid at the list price", () => {
    const calls = parsePiSession(line("anthropic", "paid", 0, 1, { input: 1_000_000 }), "s");
    expect(summarizeCell("A", "t", PASS, calls, priceOf).paid.total).toBeCloseTo(2, 10);
  });

  it("reward 0, or an exception, is not a pass", () => {
    const failed = { ...PASS, reward: 0 };
    expect(summarizeCell("A", "t", failed, [], priceOf).passed).toBe(false);
    const crashed = { ...PASS, reward: null, exception: "NonZeroAgentExitCodeError" };
    expect(summarizeCell("A", "t", crashed, [], priceOf)).toMatchObject({
      passed: false,
      exception: "NonZeroAgentExitCodeError",
    });
  });
});

describe("per configuration", () => {
  const calls = parsePiSession(SESSION, "s");
  const passed = summarizeCell("Best", "t1", PASS, calls, priceOf);
  const failed = summarizeCell("Best", "t2", { ...PASS, reward: 0 }, calls, priceOf);

  it("cost per passed task = total over ALL tasks ÷ tasks passed", () => {
    const s = summarizeConfig("Best", [passed, failed]);
    expect(s).toMatchObject({ tasks: 2, passed: 1, switches: 2 });
    expect(s.referencePerPass?.total).toBeCloseTo(2 * 0.05618, 10);
    expect(s.cacheHitRate).toBeCloseTo(60_000 / 184_000, 10);
    expect(s.medianLatencySec).toBe(2);
  });

  it("nothing passed → per-pass cost is n/a, not $0", () => {
    expect(summarizeConfig("Best", [failed]).referencePerPass).toBeNull();
  });

  it("median of an even count is the mean of the middle two", () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("run folders", () => {
  it("HELDOUT.md gives the 5 held-out ids", () => {
    expect(heldoutIds(readFileSync(join(ROOT, "HELDOUT.md"), "utf8"))).toEqual([
      "nesquena__hermes-webui-330_interface",
      "pyinfra-dev__pyinfra-1679_interface",
      "copier-org__copier-2646",
      "olofk__fusesoc-776_interface",
      "sigma67__ytmusicapi-909_interface",
    ]);
  });

  it("job names from scripts/harbor-run.sh parse; others do not", () => {
    expect(parseJobName("heldout-Best-copier-org__copier-2646-p1.2.0-20261212T080000Z")).toEqual({
      purpose: "heldout",
      config: "Best",
      task: "copier-org__copier-2646",
      policyVersion: "1.2.0",
      stamp: "20261212T080000Z",
    });
    expect(parseJobName("t22-plugin-smoke-3")).toBeNull();
  });

  it("first attempt in which the agent ran counts; setup failures before it are skipped, later runs ignored", () => {
    const choice = chooseAttempt([
      { stamp: "3", agentRan: true, exception: null },
      { stamp: "1", agentRan: false, exception: "AgentSetupTimeoutError" },
      { stamp: "2", agentRan: true, exception: null },
    ]);
    expect(choice.used?.stamp).toBe("2");
    expect(choice.skippedBefore.map((a) => a.stamp)).toEqual(["1"]);
    expect(choice.ignoredAfter.map((a) => a.stamp)).toEqual(["3"]);
  });

  it("rendering is deterministic", () => {
    const input = {
      heldout: ["t1"],
      policyVersions: ["1.2.0"],
      pricesVersion: "2026-12-09",
      configModels: { A: "google/hydrogen", B: "openrouter/lightning", Best: "copperline/auto" },
      configs: [summarizeConfig("Best", [passed()])],
      cells: [{ ...passed(), runDir: "runs/heldout/Best/t1/1" }],
      attemptNotes: [],
    };
    expect(renderResults(input)).toBe(renderResults(input));
    expect(renderResults(input)).toContain("| Best | `copperline/auto` | 1/1 |");
  });
});

describe("how to read the figures", () => {
  const quota = JSON.stringify({
    type: "message",
    timestamp: new Date(1).toISOString(),
    message: {
      role: "assistant",
      provider: "google",
      model: "hydrogen",
      stopReason: "error",
      errorMessage: "429 You exceeded your current quota",
      timestamp: 0,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    },
  });
  const aCell = summarizeCell(
    "A",
    "t1",
    { ...PASS, reward: 0 },
    parsePiSession(quota, "q"),
    priceOf,
  );

  it("a run whose last response failed is marked with its error class", () => {
    expect(aCell).toMatchObject({ completedCalls: 0, endedByError: "rate_limited" });
    const clean = parsePiSession(line("google", "hydrogen", 0, 1, { input: 5 }, "stop"), "s");
    expect(summarizeCell("A", "t", PASS, clean, priceOf)).toMatchObject({
      completedCalls: 1,
      endedByError: null,
    });
  });

  it("says that A was cut short, and lists only the figures where Best is worse", () => {
    const text = readingNotes({
      heldout: ["t1"],
      policyVersions: ["1.3.0"],
      pricesVersion: "x",
      configModels: { A: "a", B: "b", Best: "c" },
      configs: [summarizeConfig("A", [aCell]), summarizeConfig("Best", [passed()])],
      cells: [
        { ...aCell, runDir: "a" },
        { ...passed(), runDir: "b" },
      ],
      attemptNotes: [],
    }).join("\n");
    expect(text).toContain("t1: rate_limited");
    expect(text).toContain("no call completed");
    expect(text).toContain("Reference cost, all tasks: Best $0.0562, A $0.0000");
    expect(text).not.toContain("Tasks passed: Best");
    expect(text).toContain("do not show which is better");
  });
});

function passed() {
  return summarizeCell("Best", "t1", PASS, parsePiSession(SESSION, "s"), priceOf);
}
