/**
 * Picks the engine named by `engine:` in policy.yaml. This is the only place that knows which
 * engines exist; everything else talks to the Engine interface.
 */
import type { Policy } from "../policy/load";
import type { Engine, EngineTiers } from "./engine";
import { LogisticEngine, loadWeights } from "./logistic";
import { RulesEngine } from "./rules";

export function engineTiers(policy: Policy): EngineTiers {
  return { names: policy.tiers.map((t) => t.name), start: policy.start.tier.name };
}

/** A bad weights file throws (WeightsError): a loud load failure, never a silent default. */
export function createEngine(policy: Policy): Engine {
  switch (policy.engine) {
    case "rules":
      return new RulesEngine(engineTiers(policy));
    case "logistic":
      return new LogisticEngine(engineTiers(policy), loadWeights());
  }
}
