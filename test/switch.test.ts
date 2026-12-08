import { describe, expect, it } from "vitest";
import { switchLosses } from "../src/switch";
import { OPUS, SONNET } from "./fixtures";

describe("switchLosses", () => {
  it("loses nothing on the first request", () => {
    expect(switchLosses(null, { model: OPUS, thinkingLevel: "medium" })).toEqual([]);
  });

  it("loses nothing when model and effort are unchanged", () => {
    expect(
      switchLosses(
        { model: OPUS, thinkingLevel: "medium" },
        { model: OPUS, thinkingLevel: "medium" },
      ),
    ).toEqual([]);
  });

  it("loses the prompt cache and thinking blocks on a model switch", () => {
    expect(
      switchLosses(
        { model: OPUS, thinkingLevel: "medium" },
        { model: SONNET, thinkingLevel: "medium" },
      ),
    ).toEqual(["prompt_cache", "thinking_blocks"]);
  });

  it("flags a possible cache loss on an effort change (SOURCES M12-M14)", () => {
    expect(
      switchLosses(
        { model: OPUS, thinkingLevel: "medium" },
        { model: OPUS, thinkingLevel: "high" },
      ),
    ).toEqual(["prompt_cache_possible"]);
  });
});
