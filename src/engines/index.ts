/**
 * Picks the engine named by `engine:` in policy.yaml. This is the only place that knows which
 * engines exist; everything else talks to the Engine interface.
 */
import type { Policy } from "../policy/load";
import type { Engine, EngineTiers } from "./engine";
import { RulesEngine } from "./rules";

export class EngineNotAvailableError extends Error {
  constructor(name: string) {
    super(`policy.yaml asks for engine "${name}", which is not built yet (plan T23).`);
    this.name = "EngineNotAvailableError";
  }
}

export function engineTiers(policy: Policy): EngineTiers {
  return { names: policy.tiers.map((t) => t.name), start: policy.start.tier.name };
}

/** Throws for an engine that does not exist yet: a loud load failure, never a silent default. */
export function createEngine(policy: Policy): Engine {
  switch (policy.engine) {
    case "rules":
      return new RulesEngine(engineTiers(policy));
    case "logistic":
      throw new EngineNotAvailableError(policy.engine);
  }
}
