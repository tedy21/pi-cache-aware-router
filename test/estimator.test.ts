import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CacheState, CallPrice, CallShape } from "../src/cost/estimator";
import { coldReasonFor, estimateSwitch, priceCall, referenceCostUsd } from "../src/cost/estimator";
import { loadPolicy, priceOf } from "../src/policy/load";

/** The brief's example: frontier at base price P, read 0.05x, write 1.25x (SOURCES M5, M6). */
const P = 5;
const FRONTIER: CallPrice = {
  model: { provider: "test", id: "frontier" },
  input: P,
  output: 25,
  cache_read: 0.05 * P,
  cache_write: 1.25 * P,
  cache_ttl_seconds: 300,
};
/** "A model at one fifth of that price", same multipliers. */
const FIFTH: CallPrice = {
  model: { provider: "test", id: "fifth" },
  input: P / 5,
  output: 5,
  cache_read: (0.05 * P) / 5,
  cache_write: (1.25 * P) / 5,
  cache_ttl_seconds: 300,
};

const PREFIX_60K: CallShape = { prefixTokens: 60_000, newInputTokens: 0, expectedOutputTokens: 0 };

function warmOn(model: CallPrice, seconds = 30): CacheState {
  return {
    model: model.model,
    secondsSinceLastRequestStart: seconds,
    compactedSinceLastCall: false,
    effortChanged: false,
  };
}

/** USD -> "token-equivalents at the frontier input price", the brief's unit. */
const tokenEquivalents = (usd: number) => (usd * 1_000_000) / P;

describe("the brief's worked example (60k prefix, warm frontier cache)", () => {
  const estimate = estimateSwitch(FRONTIER, FIFTH, PREFIX_60K, warmOn(FRONTIER));

  it("staying costs 60,000 x 0.05 = 3,000 token-equivalents", () => {
    expect(estimate.stay.cache).toBe("warm");
    expect(tokenEquivalents(estimate.stay.usd.total)).toBeCloseTo(3_000, 6);
  });

  it("switching costs 60,000 x 1.25 / 5 = 15,000: five times dearer on this call", () => {
    expect(estimate.switchTo.coldReason).toBe("model_changed");
    expect(tokenEquivalents(estimate.switchTo.usd.total)).toBeCloseTo(15_000, 6);
    expect(estimate.switchTo.usd.total / estimate.stay.usd.total).toBeCloseTo(5, 9);
  });

  it("pays back only over the calls that follow: break-even after 5 more calls", () => {
    // extra now 12,000; later calls 3,000 vs 600 warm, saving 2,400 each: 12,000 / 2,400 = 5.
    expect(tokenEquivalents(estimate.extraNowUsd)).toBeCloseTo(12_000, 6);
    expect(tokenEquivalents(estimate.savingPerLaterCallUsd)).toBeCloseTo(2_400, 6);
    expect(estimate.paysBackWithinCalls).toBe(5);
  });
});

describe("cold moments are the cheap moments to switch", () => {
  it.each([
    ["idle past the cache lifetime", { ...warmOn(FRONTIER, 301) }, "idle_past_ttl"],
    ["after a compaction", { ...warmOn(FRONTIER), compactedSinceLastCall: true }, "compacted"],
    [
      "after an effort change (until E4)",
      { ...warmOn(FRONTIER), effortChanged: true },
      "effort_changed",
    ],
    [
      "on the first call",
      { ...warmOn(FRONTIER), model: null, secondsSinceLastRequestStart: null },
      "first_call",
    ],
  ] as const)(
    "%s: staying is cold too, so the cheaper model pays at once",
    (_name, state, reason) => {
      const estimate = estimateSwitch(FRONTIER, FIFTH, PREFIX_60K, state);
      expect(estimate.stay.coldReason).toBe(reason);
      expect(tokenEquivalents(estimate.stay.usd.total)).toBeCloseTo(75_000, 6);
      expect(estimate.extraNowUsd).toBeLessThan(0);
      expect(estimate.paysBackWithinCalls).toBe(0);
    },
  );
});

describe("cache lifetime", () => {
  it("counts from the previous request's start: warm below the TTL, cold at it (M3)", () => {
    expect(coldReasonFor(warmOn(FRONTIER, 299.9), FRONTIER)).toBeNull();
    expect(coldReasonFor(warmOn(FRONTIER, 300), FRONTIER)).toBe("idle_past_ttl");
  });

  it("uses the current model's own lifetime", () => {
    const longCache = { ...FRONTIER, cache_ttl_seconds: 1_800 };
    expect(coldReasonFor(warmOn(longCache, 600), longCache)).toBeNull();
  });

  it("treats a cache written by another model as cold", () => {
    expect(coldReasonFor(warmOn(FIFTH), FRONTIER)).toBe("model_changed");
  });
});

describe("priceCall", () => {
  it("bills each token at exactly one rate: read, cold input, or output (M9)", () => {
    const shape = { prefixTokens: 10_000, newInputTokens: 2_000, expectedOutputTokens: 1_000 };
    const warm = priceCall(FRONTIER, shape, null);
    expect(warm.tokens).toEqual({ cacheRead: 10_000, coldInput: 2_000, output: 1_000 });
    expect(warm.usd.cacheRead).toBeCloseTo(0.0025, 12);
    expect(warm.usd.coldInput).toBeCloseTo(0.0125, 12);
    expect(warm.usd.output).toBeCloseTo(0.025, 12);
    expect(warm.usd.total).toBeCloseTo(0.04, 12);

    const cold = priceCall(FRONTIER, shape, "idle_past_ttl");
    expect(cold.tokens).toEqual({ cacheRead: 0, coldInput: 12_000, output: 1_000 });
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("rejects a token count of %s", (bad) => {
    expect(() => priceCall(FRONTIER, { ...PREFIX_60K, newInputTokens: bad }, null)).toThrow(
      RangeError,
    );
  });
});

describe("step-up to a dearer model", () => {
  it("never pays back in cost: the policy allows it on quality grounds only", () => {
    const estimate = estimateSwitch(FIFTH, FRONTIER, PREFIX_60K, warmOn(FIFTH));
    expect(estimate.extraNowUsd).toBeGreaterThan(0);
    expect(estimate.savingPerLaterCallUsd).toBeLessThan(0);
    expect(estimate.paysBackWithinCalls).toBeNull();
  });
});

describe("our real pair (policy/prices.yaml 2026-12-09)", () => {
  const policy = loadPolicy(join(import.meta.dirname, "..", "policy"));
  const a = priceOf(policy, { provider: "google", id: "gemini-4-hydrogen" });
  const b = priceOf(policy, { provider: "openrouter", id: "nvidia/nemotron-3.5-lightning:free" });

  it("step-down A -> B pays at once: B's cold prefix ($0.07/M) is below A's warm read ($0.075/M)", () => {
    const estimate = estimateSwitch(a, b, PREFIX_60K, warmOn(a));
    expect(estimate.stay.usd.total).toBeCloseTo(0.0045, 12);
    expect(estimate.switchTo.usd.total).toBeCloseTo(0.0042, 12);
    expect(estimate.paysBackWithinCalls).toBe(0);
  });

  it("step-up B -> A on a warm 60k prefix makes the next call 150x dearer", () => {
    const estimate = estimateSwitch(b, a, PREFIX_60K, warmOn(b));
    expect(estimate.stay.usd.total).toBeCloseTo(0.0006, 12);
    expect(estimate.switchTo.usd.total).toBeCloseTo(0.09, 12);
    expect(estimate.switchTo.usd.total / estimate.stay.usd.total).toBeCloseTo(150, 6);
    expect(estimate.paysBackWithinCalls).toBeNull();
  });
});

describe("referenceCostUsd", () => {
  it("prices each reported token at exactly one rate", () => {
    const price = {
      model: { provider: "p", id: "m" },
      input: 2,
      output: 10,
      cache_read: 0.1,
      cache_write: 2.5,
      cache_ttl_seconds: 300,
    };
    // 1M uncached x 2 + 1M read x 0.1 + 1M write x 2.5 + 1M out x 10 = 14.6
    expect(
      referenceCostUsd(price, { uncachedInput: 1e6, cacheRead: 1e6, cacheWrite: 1e6, output: 1e6 }),
    ).toBeCloseTo(14.6, 10);
  });
});
