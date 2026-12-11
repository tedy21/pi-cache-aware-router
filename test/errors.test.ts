/**
 * FAILOVER by error class (plan T21b). Message texts: Pi's own routing error (seen in runs/harbor-smoke),
 * and the shapes the 10x free-keys guide and provider docs describe. Unknown text is "other".
 */
import { describe, expect, it } from "vitest";
import { ERROR_CLASSES, classifyError } from "../src/policy/errors";
import { isCoolingDown, recordHealth } from "../src/policy/trackers";
import { SONNET as LIGHTNING, testPolicy } from "./fixtures";

const POLICY = testPolicy();

describe("classifyError", () => {
  it.each([
    ["413 Request Entity Too Large", "too_large"],
    ["400 This model's maximum context length is 131072 tokens", "too_large"],
    ["prompt is too long: 210000 tokens > 200000 maximum", "too_large"],
    ["429 Too Many Requests", "rate_limited"],
    [
      '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded"}}',
      "rate_limited",
    ],
    ["Rate limit exceeded: free-models-per-day", "rate_limited"],
    ["503 Service Unavailable", "overloaded"],
    [
      '{"error":{"code":503,"message":"The model is overloaded. Please try again later."}}',
      "overloaded",
    ],
    ["502 Bad Gateway", "overloaded"],
    ["Request timed out", "overloaded"],
    ["401 Unauthorized", "auth"],
    ["API key not valid. Please pass a valid API key.", "auth"],
    [
      "Virtual model copperline/auto routed to openrouter/nvidia/nemotron-3.5-lightning:free, which has no credentials.",
      "auth",
    ],
    ["something odd happened", "other"],
    ["", "other"],
  ] as const)("%s → %s", (text, expected) => {
    expect(classifyError(text)).toBe(expected);
  });

  it("a 413 that also mentions a limit is too_large, not rate_limited (order matters)", () => {
    expect(classifyError("413 request too large: exceeds the token limit")).toBe("too_large");
  });

  it("missing text is other", () => {
    expect(classifyError(undefined)).toBe("other");
    expect(classifyError(null)).toBe("other");
  });
});

describe("FAILOVER rest times by class", () => {
  const rule = POLICY.rules.FAILOVER;

  it.each([
    ["too_large", rule.too_large_cooldown_seconds],
    ["rate_limited", rule.rate_limited_cooldown_seconds],
    ["auth", rule.auth_cooldown_seconds],
  ] as const)("%s rests the model after ONE error, for its own time", (errorClass, seconds) => {
    const tracks = recordHealth(POLICY, new Map(), LIGHTNING, errorClass, 0);
    expect(isCoolingDown(tracks, LIGHTNING, 0)).toBe(true);
    expect(isCoolingDown(tracks, LIGHTNING, seconds * 1000 - 1)).toBe(true);
    expect(isCoolingDown(tracks, LIGHTNING, seconds * 1000)).toBe(false);
  });

  it.each(["overloaded", "other"] as const)(
    "%s needs errors_before_cooldown errors in a row (retry first)",
    (errorClass) => {
      let tracks = recordHealth(POLICY, new Map(), LIGHTNING, errorClass, 0);
      expect(isCoolingDown(tracks, LIGHTNING, 0)).toBe(false);
      tracks = recordHealth(POLICY, tracks, LIGHTNING, errorClass, 1);
      expect(rule.errors_before_cooldown).toBe(2);
      expect(isCoolingDown(tracks, LIGHTNING, 1)).toBe(true);
    },
  );

  it("the class list is complete", () => {
    expect([...ERROR_CLASSES].sort()).toEqual(
      ["auth", "other", "overloaded", "rate_limited", "too_large"].sort(),
    );
  });
});
