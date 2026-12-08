import type { ModelRef, ThinkingLevel } from "./types";
import { sameModel } from "./types";

/**
 * What a routing decision gives up compared with the previous request.
 * - prompt_cache: a different model cannot read the old model's cache (BRIEF; SOURCES M11).
 * - thinking_blocks: Pi drops another model's thinking blocks after a switch (BRIEF; SOURCES M25).
 * - prompt_cache_possible: same model, different effort. Both providers say effort or thinking
 *   changes *can* invalidate caches (SOURCES M12-M14); experiment E4 measures it.
 */
export type SwitchLoss = "prompt_cache" | "thinking_blocks" | "prompt_cache_possible";

export function switchLosses(
  previous: { readonly model: ModelRef; readonly thinkingLevel: ThinkingLevel | null } | null,
  next: { readonly model: ModelRef; readonly thinkingLevel: ThinkingLevel },
): SwitchLoss[] {
  if (previous === null) return [];
  if (!sameModel(previous.model, next.model)) return ["prompt_cache", "thinking_blocks"];
  if (previous.thinkingLevel !== null && previous.thinkingLevel !== next.thinkingLevel) {
    return ["prompt_cache_possible"];
  }
  return [];
}
