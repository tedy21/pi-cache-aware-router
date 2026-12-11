import { describe, expect, it } from "vitest";
import { decideSkeleton, MissingDefaultModelError } from "../src/skeleton";
import { OPUS, SONNET } from "./fixtures";
import type { RouteInput } from "../src/types";

const base: RouteInput = {
  reason: "user",
  requestedThinkingLevel: "medium",
  previous: null,
  contextTokens: null,
  messageCount: 1,
  secondsSinceLastRequestStart: null,
  signals: { pathsTouched: [], failedCommandsInARow: 0, turns: [] },
};

describe("decideSkeleton", () => {
  it("starts on the configured default when the session has no earlier response", () => {
    const d = decideSkeleton(base, OPUS);
    expect(d.model).toEqual(OPUS);
    expect(d.thinkingLevel).toBe("medium");
    expect(d.rule).toBe("START-DEFAULT");
  });

  it("stays on the previous model and its thinking level, whatever the request reason", () => {
    for (const reason of ["user", "continuation", "retry", "direct"] as const) {
      const d = decideSkeleton(
        { ...base, reason, previous: { model: SONNET, thinkingLevel: "high" } },
        OPUS,
      );
      expect(d.model).toEqual(SONNET);
      expect(d.thinkingLevel).toBe("high");
      expect(d.rule).toBe("STAY-PREVIOUS");
    }
  });

  it("uses the requested level when the previous response recorded none", () => {
    const d = decideSkeleton({ ...base, previous: { model: SONNET, thinkingLevel: null } }, OPUS);
    expect(d.thinkingLevel).toBe("medium");
  });

  it("fails loudly, never silently, when there is nothing to stay on and no default", () => {
    expect(() => decideSkeleton(base, null)).toThrow(MissingDefaultModelError);
  });
});
