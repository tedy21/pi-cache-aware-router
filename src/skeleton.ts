import type { Decision, ModelRef, RouteInput } from "./types";
import { formatModel } from "./types";

/**
 * Temporary decision rule for the T07 skeleton: never switch.
 *
 * It mixes "suggest" and "decide" in one function on purpose, as a placeholder. From T18/T20 the
 * engines only recommend and the policy engine decides; this file is then deleted.
 */
export const SKELETON_ENGINE_NAME = "skeleton-stay";

export class MissingDefaultModelError extends Error {
  constructor() {
    super(
      "copperline/auto has no earlier response to stay on and no default model. " +
        "Set ROUTER_DEFAULT_MODEL=<provider>/<model-id>.",
    );
    this.name = "MissingDefaultModelError";
  }
}

export function decideSkeleton(input: RouteInput, defaultModel: ModelRef | null): Decision {
  const previous = input.previous;
  if (previous !== null) {
    return {
      model: previous.model,
      thinkingLevel: previous.thinkingLevel ?? input.requestedThinkingLevel,
      confidence: 1,
      rule: "STAY-PREVIOUS",
      why:
        `Stayed on ${formatModel(previous.model)}: the skeleton router never switches, ` +
        "so the prompt cache and earlier thinking blocks stay valid.",
    };
  }
  if (defaultModel === null) {
    throw new MissingDefaultModelError();
  }
  return {
    model: defaultModel,
    thinkingLevel: input.requestedThinkingLevel,
    confidence: 1,
    rule: "START-DEFAULT",
    why: `No earlier response in this session, so started on the configured default ${formatModel(defaultModel)}.`,
  };
}
