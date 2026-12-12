/** Published held-out traces, decision explanations and the cache-block check. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPolicy } from "../src/policy/load";
import { checkBlocks } from "../src/results/cache-blocks";
import { parseHarborResult, parsePiSession } from "../src/results/compute";
import { explainRecord } from "../src/trace/explain";
import { withTaskOutcome } from "../src/trace/publish";
import type { DecisionRecord, TraceRecord } from "../src/trace/schema";

const ROOT = join(import.meta.dirname, "..");
/** A committed tuning run: real records, not synthetic ones. */
const RUN = join(ROOT, "runs/tune/Best/BerriAI__litellm-14715/20261212T135428Z");
const TRACE = readFileSync(
  join(RUN, "copperline-traces/01a26a8a-c957-753d-8ad9-1d20a0ea148b.jsonl"),
  "utf8",
);
const lines = TRACE.trimEnd().split("\n");
function decision(seq: number): DecisionRecord {
  const found = lines
    .map((l) => JSON.parse(l) as TraceRecord)
    .flatMap((r) => (r.type === "decision" && r.seq === seq ? [r] : []))[0];
  if (found === undefined) throw new Error(`no decision ${String(seq)}`);
  return found;
}

describe("withTaskOutcome", () => {
  const harbor = parseHarborResult(readFileSync(join(RUN, "harbor-result.json"), "utf8"), "r");
  const published = withTaskOutcome(TRACE, "t", harbor, "src")
    .trimEnd()
    .split("\n")
    .map((l) => JSON.parse(l) as Record<string, unknown>);

  it("adds the task outcome to every decision and changes nothing else", () => {
    expect(published).toHaveLength(lines.length);
    published.forEach((record, i) => {
      const { taskOutcome, ...rest } = record;
      expect(rest).toEqual(JSON.parse(lines[i] ?? ""));
      if (record["type"] === "decision") {
        expect(taskOutcome).toEqual({
          task: "t",
          passed: false,
          reward: 0,
          exception: null,
          source: "src",
        });
      } else expect(taskOutcome).toBeUndefined();
    });
  });
});

describe("explainRecord", () => {
  const policy = loadPolicy(join(ROOT, "policy"));

  it("answers which model, why, and what staying would have cost, from the record", () => {
    const record = decision(10);
    const text = explainRecord(record, policy);
    expect(text).toContain("1. Which model ran: nvidia/nvidia/nemotron-3.5-lightning-30b-a3b");
    expect(text).toContain(`rule ${String(record.policy.rule)}`);
    expect(text).toContain(`estimated $${(record.estimate?.stay.usd.total ?? 0).toFixed(6)}`);
    expect(text).toContain("Not taken: google/gemini-4-hydrogen");
    expect(text).toContain(`Reported: ${String(record.actual?.cacheRead)} cached`);
  });

  it("a first call has no previous model, and says so", () => {
    expect(explainRecord(decision(1), policy)).toContain("no previous model");
  });
});

describe("checkBlocks", () => {
  const message = (input: number, cacheRead: number, output: number) =>
    JSON.stringify({
      type: "message",
      timestamp: "2026-12-12T00:00:00Z",
      message: {
        role: "assistant",
        provider: "nvidia",
        model: "m",
        stopReason: "toolUse",
        timestamp: 0,
        usage: { input, cacheRead, cacheWrite: 0, output },
      },
    });

  it("counts whole blocks and exact predictions", () => {
    // 250 + 60 = 310 -> 3 blocks of 100 = 300 (exact); then 350 + 10 = 360 -> 300, reported 200 (miss)
    const calls = parsePiSession(
      [message(250, 0, 60), message(50, 300, 10), message(200, 200, 5)].join("\n"),
      "s",
    );
    expect(checkBlocks(calls, "nvidia", 100)).toEqual({
      calls: 3,
      wholeBlocks: 3,
      followUps: 2,
      exact: 1,
    });
    expect(checkBlocks(calls, "google", 100).calls).toBe(0);
  });
});
