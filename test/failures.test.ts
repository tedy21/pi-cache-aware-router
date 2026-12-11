/**
 * PREDICTIONS.md Tests coded as functions (plan T29). Records here are SYNTHETIC (hand-written in
 * the decision-record shape) and test the Tests, not our runs. The probabilities are read from the
 * real PREDICTIONS.md at tag `interim`.
 */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { ScoredRecord } from "../src/failures/score";
import {
  brierScore,
  evidenceStatus,
  groupFailures,
  parsePredictions,
  reachedProvider,
  scorePredictions,
} from "../src/failures/score";

const FLOOR = { folders: ["payments", "auth"], minTierRank: 1 };
const INTERIM = parsePredictions(
  execFileSync("git", ["show", "interim:PREDICTIONS.md"], { encoding: "utf8" }),
);

let seq = 0;
function rec(overrides: Partial<ScoredRecord>): ScoredRecord {
  seq += 1;
  return {
    ref: `t.jsonl#seq=${String(seq)}`,
    sessionId: "s1",
    seq,
    ts: "2026-12-12T10:00:00.000Z",
    outcome: "completed",
    error: null,
    chosenProvider: "google",
    chosenModel: "hydrogen",
    chosenTierRank: 1,
    pathsTouched: [],
    cacheRead: 0,
    tokens: null,
    induced: false,
    ...overrides,
  };
}
const score = (records: ScoredRecord[], adjudications = []) =>
  Object.fromEntries(
    scorePredictions(records, INTERIM, FLOOR, adjudications).map((s) => [s.id, s]),
  );

describe("probabilities as committed at the interim", () => {
  it("reads all five", () => {
    expect(Object.fromEntries(INTERIM)).toEqual({
      S1: 0.4,
      S3: 0.1,
      S4: 0.1,
      S5: 0.3,
      "routing-doesnt-pay": 0.05,
    });
  });

  it("no failure at all: Brier = mean of p²", () => {
    const scores = scorePredictions([], INTERIM, FLOOR, []);
    expect(brierScore(scores)).toBeCloseTo((0.16 + 0.01 + 0.01 + 0.09 + 0.0025) / 5, 10);
  });
});

describe("each Test", () => {
  it("S1 needs a 429 AND another session active in the 60 s before", () => {
    const alone = rec({ outcome: "error", error: "429 Too Many Requests" });
    expect(score([alone])["S1"]?.outcome).toBe(0);
    const other = rec({ sessionId: "s2", ts: "2026-12-12T09:59:30.000Z" });
    expect(score([alone, other])["S1"]?.outcome).toBe(1);
    const tooEarly = rec({ sessionId: "s2", ts: "2026-12-12T09:58:00.000Z" });
    expect(score([alone, tooEarly])["S1"]?.outcome).toBe(0);
  });

  it("S4 needs an earlier completed call to the same provider in the same session", () => {
    const refused = rec({ outcome: "error", error: "401 Unauthorized", seq: 10 });
    expect(score([refused])["S4"]?.outcome).toBe(0);
    expect(score([rec({ seq: 5 }), refused])["S4"]?.outcome).toBe(1);
    expect(score([rec({ seq: 5, chosenProvider: "openrouter" }), refused])["S4"]?.outcome).toBe(0);
  });

  it("our own 'no credentials' routing error is NOT S4 (wording not in the Test, and nothing completed)", () => {
    const r = rec({
      outcome: "error",
      error: "Virtual model copperline/auto routed to x, which has no credentials.",
    });
    expect(score([r])["S4"]?.outcome).toBe(0);
  });

  it("S5: a 413 or context-length error", () => {
    expect(
      score([rec({ outcome: "error", error: "413 Request Entity Too Large" })])["S5"]?.outcome,
    ).toBe(1);
    expect(score([rec({ outcome: "error", error: "503 overloaded" })])["S5"]?.outcome).toBe(0);
  });

  it("S3 part (a) matched without a ruling stops scoring; a ruling decides", () => {
    const below = rec({ chosenTierRank: 0, pathsTouched: ["src/payments/charge.ts"] });
    expect(score([below])["S3"]?.needsRuling).toBe(true);
    const ruled = score([below], [
      { prediction: "S3", partB: false, evidence: "no key renamed (diff)" },
    ] as never);
    expect(ruled["S3"]).toMatchObject({ needsRuling: false, outcome: 0 });
  });

  it("routing-doesnt-pay part (a): same model, cache hit then miss within 5 min", () => {
    const hit = rec({ seq: 1, cacheRead: 30_000 });
    const miss = rec({ seq: 2, cacheRead: 0, ts: "2026-12-12T10:02:00.000Z" });
    expect(score([hit, miss])["routing-doesnt-pay"]?.needsRuling).toBe(true);
    const late = rec({ seq: 3, cacheRead: 0, ts: "2026-12-12T10:06:00.000Z", sessionId: "s9" });
    expect(
      score([rec({ seq: 1, sessionId: "s9", cacheRead: 5 }), late])["routing-doesnt-pay"]?.matches,
    ).toHaveLength(0);
  });

  it("records outside 2026-12-09..12 are not scored", () => {
    const old = rec({ outcome: "error", error: "413", ts: "2026-12-08T10:00:00.000Z" });
    expect(score([old])["S5"]?.outcome).toBe(0);
  });
});

describe("failure groups", () => {
  it("groups by error class, route_failed separately", () => {
    const groups = groupFailures([
      rec({ outcome: "error", error: "429" }),
      rec({ outcome: "error", error: "which has no credentials" }),
      rec({ outcome: "route_failed", error: "no allowed model" }),
      rec({}),
    ]);
    expect(groups.map((g) => [g.errorClass, g.records.length])).toEqual([
      ["auth", 1],
      ["rate_limited", 1],
      ["route_failed", 1],
    ]);
  });
});

describe("induced faults and provider evidence", () => {
  it("an induced record that meets a Test does NOT decide the prediction without a ruling", () => {
    const fake429 = rec({ outcome: "error", error: "429 Too Many Requests", induced: true });
    const other = rec({ sessionId: "s2", ts: "2026-12-12T09:59:50.000Z" });
    const s1 = score([fake429, other])["S1"];
    expect(s1).toMatchObject({ needsRuling: true, outcome: 0 });
    const ruled = score([fake429, other], [
      { prediction: "S1", partB: false, evidence: "429 injected on purpose" },
    ] as never)["S1"];
    expect(ruled).toMatchObject({ needsRuling: false, outcome: 0 });
  });

  it("a natural record still decides it, even if an induced one matches too", () => {
    const natural429 = rec({ outcome: "error", error: "429", sessionId: "n" });
    const induced429 = rec({ outcome: "error", error: "429", sessionId: "i", induced: true });
    const otherSession = rec({ sessionId: "x", ts: "2026-12-12T09:59:50.000Z" });
    expect(score([natural429, induced429, otherSession])["S1"]).toMatchObject({
      outcome: 1,
      needsRuling: false,
    });
  });

  it("no credentials and network failures are ours, not provider observations", () => {
    expect(
      reachedProvider(rec({ outcome: "error", error: "routed to x, which has no credentials." })),
    ).toBe(false);
    expect(
      reachedProvider(
        rec({ outcome: "error", error: "Connection error.: getaddrinfo EAI_AGAIN openrouter.ai" }),
      ),
    ).toBe(false);
    expect(reachedProvider(rec({ outcome: "error", error: "429 Too Many Requests" }))).toBe(true);
    expect(reachedProvider(rec({ outcome: "completed" }))).toBe(true);
    expect(reachedProvider(rec({ outcome: "aborted", tokens: 120 }))).toBe(true);
  });

  it("evidence status counts in-scope, provider-reached and induced records", () => {
    const status = evidenceStatus([
      rec({ outcome: "error", error: "which has no credentials" }),
      rec({ outcome: "completed" }),
      rec({ outcome: "error", error: "getaddrinfo EAI_AGAIN", induced: true }),
      rec({ outcome: "completed", ts: "2026-12-08T00:00:00.000Z" }),
    ]);
    expect(status).toEqual({ inScope: 3, reachedProvider: 1, induced: 1 });
  });
});
