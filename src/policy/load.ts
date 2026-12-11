/**
 * Loads and checks policy/policy.yaml + policy/prices.yaml. Anything wrong stops the router at load
 * time with every problem listed: a router running on a half-read policy is worse than none.
 *
 * Two passes:
 * 1. Shape (schema.ts): types, ranges, required and unknown keys.
 * 2. Meaning (checkMeaning): names that must refer to each other do (tiers, prices, the off model),
 *    and numbers that must agree do.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { parse as parseYaml } from "yaml";
import { ConfigError, parseModelRef } from "../config";
import type { ModelRef, ThinkingLevel } from "../types";
import { formatModel, sameModel } from "../types";
import type { PolicyFile, PriceRow, PricesFile } from "./schema";
import { PolicyFileSchema, PricesFileSchema } from "./schema";

export const POLICY_FILE = "policy.yaml";
export const PRICES_FILE = "prices.yaml";

export interface Tier {
  readonly name: string;
  /** 0 = cheapest. Higher rank = higher tier. */
  readonly rank: number;
  readonly models: readonly ModelRef[];
}

export interface ModelPrice extends PriceRow {
  readonly model: ModelRef;
}

export interface Policy {
  readonly version: string;
  readonly pricesVersion: string;
  readonly engine: PolicyFile["engine"];
  /** Cheapest first. */
  readonly tiers: readonly Tier[];
  readonly start: { readonly tier: Tier; readonly effort: ThinkingLevel };
  readonly offModel: ModelRef;
  /** Rule parameters, keyed by the same rule ids that appear in traces and POLICY.md. */
  readonly rules: PolicyFile["rules"];
  /** Keyed by "provider/model-id". */
  readonly prices: ReadonlyMap<string, ModelPrice>;
  /**
   * sha256 over both files' exact bytes. Recorded in plugin_loaded, so every trace says which
   * policy produced it, and the frozen held-out policy (plan T26) can be proven unchanged.
   */
  readonly sha256: string;
}

/** Every problem found, so one edit-and-reload fixes them all. */
export class PolicyError extends ConfigError {
  constructor(
    readonly where: string,
    readonly problems: readonly string[],
  ) {
    super(
      `${where} is invalid (${String(problems.length)} problem${problems.length === 1 ? "" : "s"}):\n` +
        problems.map((problem) => `  - ${problem}`).join("\n"),
    );
    this.name = "PolicyError";
  }
}

/** Reads both files from `dir` and checks them. Throws PolicyError (or a file-system error). */
export function loadPolicy(dir: string): Policy {
  return parsePolicy({
    policyText: readFileSync(join(dir, POLICY_FILE), "utf8"),
    pricesText: readFileSync(join(dir, PRICES_FILE), "utf8"),
    policyName: join(dir, POLICY_FILE),
    pricesName: join(dir, PRICES_FILE),
  });
}

export function parsePolicy(input: {
  readonly policyText: string;
  readonly pricesText: string;
  readonly policyName?: string;
  readonly pricesName?: string;
}): Policy {
  const policyName = input.policyName ?? POLICY_FILE;
  const pricesName = input.pricesName ?? PRICES_FILE;
  const policyFile = readShape(PolicyFileSchema, input.policyText, policyName);
  const pricesFile = readShape(PricesFileSchema, input.pricesText, pricesName);
  const sha256 = createHash("sha256")
    .update(input.policyText)
    .update("\0")
    .update(input.pricesText)
    .digest("hex");
  return checkMeaning(policyFile, pricesFile, sha256, `${policyName} + ${pricesName}`);
}

function readShape<S extends TSchema>(schema: S, text: string, name: string): Static<S> {
  let data: unknown;
  try {
    // Duplicate keys are an error (yaml's default): a second FLOOR-SENSITIVE would silently win.
    data = parseYaml(text, { prettyErrors: true });
  } catch (error) {
    throw new PolicyError(name, [
      `not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
    ]);
  }
  if (Value.Check(schema, data)) return data;
  throw new PolicyError(name, describeSchemaErrors(schema, data));
}

function quoted(values: readonly unknown[]): string {
  return values.map((value) => JSON.stringify(value)).join(", ");
}

/** Turns TypeBox's raw errors into one readable line per problem. */
export function describeSchemaErrors(schema: TSchema, data: unknown): string[] {
  const problems: string[] = [];
  /** Allowed values of a union of literals, per path, gathered from its failed branches. */
  const allowed = new Map<string, unknown[]>();
  for (const error of Value.Errors(schema, data)) {
    const path = displayPath(data, error.instancePath);
    const params = error.params as Record<string, unknown>;
    const got = `got ${JSON.stringify(valueAt(data, error.instancePath))}`;
    if (error.keyword === "boolean") {
      // Same problem as the "additionalProperties" error reported next to it.
      continue;
    } else if (error.keyword === "const") {
      allowed.set(path, [...(allowed.get(path) ?? []), params["allowedValue"]]);
    } else if (error.keyword === "anyOf") {
      const values = allowed.get(path);
      problems.push(
        values === undefined
          ? `${path}: ${error.message}; ${got}`
          : `${path}: must be one of ${quoted(values)}; ${got}`,
      );
    } else if (error.keyword === "additionalProperties") {
      const keys = (params["additionalProperties"] as unknown[] | undefined) ?? [];
      problems.push(
        `${path}: unknown key${keys.length === 1 ? "" : "s"} ${quoted(keys)} (misspelt?)`,
      );
    } else if (error.keyword === "required") {
      const keys = (params["requiredProperties"] as unknown[] | undefined) ?? [];
      problems.push(
        keys.length === 0 ? `${path}: ${error.message}` : `${path}: missing ${quoted(keys)}`,
      );
    } else {
      problems.push(`${path}: ${error.message}; ${got}`);
    }
  }
  return problems.length > 0 ? problems : ["does not match the expected shape"];
}

/**
 * Splits a JSON pointer into keys by walking the data. TypeBox does not escape "/" inside keys
 * (seen 12-11 with typebox 1.3.27), and model ids such as "google/gemini-4-hydrogen" contain one,
 * so a plain split would break them apart. Takes the shortest run of parts that is a real key.
 */
function pathKeys(data: unknown, instancePath: string): string[] {
  if (instancePath === "") return [];
  const parts = instancePath
    .slice(1)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
  const keys: string[] = [];
  let current: unknown = data;
  let index = 0;
  while (index < parts.length) {
    let end = index + 1;
    const container =
      current !== null && typeof current === "object" ? (current as Record<string, unknown>) : null;
    while (
      container !== null &&
      end < parts.length &&
      !(parts.slice(index, end).join("/") in container)
    ) {
      end += 1;
    }
    const key = parts.slice(index, end).join("/");
    keys.push(key);
    current = container === null ? undefined : container[key];
    index = end;
  }
  return keys;
}

function displayPath(data: unknown, instancePath: string): string {
  return instancePath === "" ? "(top level)" : pathKeys(data, instancePath).join(".");
}

function valueAt(data: unknown, instancePath: string): unknown {
  let current: unknown = data;
  for (const key of pathKeys(data, instancePath)) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function checkMeaning(
  policyFile: PolicyFile,
  pricesFile: PricesFile,
  sha256: string,
  where: string,
): Policy {
  const problems: string[] = [];

  function model(text: string, field: string): ModelRef | null {
    try {
      return parseModelRef(text);
    } catch (error) {
      problems.push(`${field}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  if (policyFile.prices_version !== pricesFile.version) {
    problems.push(
      `prices_version: policy.yaml was written against prices "${policyFile.prices_version}", ` +
        `but prices.yaml is "${pricesFile.version}"`,
    );
  }

  const prices = new Map<string, ModelPrice>();
  for (const [text, row] of Object.entries(pricesFile.models)) {
    const ref = model(text, `prices.yaml models.${text}`);
    if (ref === null) continue;
    if (row.cache_read > row.input) {
      problems.push(
        `prices.yaml models.${text}: cache_read (${String(row.cache_read)}) is dearer than input ` +
          `(${String(row.input)}); a cache read is never dearer than an uncached token`,
      );
    }
    if (row.cache_write < row.input) {
      problems.push(
        `prices.yaml models.${text}: cache_write (${String(row.cache_write)}) is below input ` +
          `(${String(row.input)}); a cold prefix is billed at least at the input price ` +
          "(write the input price when the provider has no write premium)",
      );
    }
    prices.set(formatModel(ref), { ...row, model: ref });
  }

  const tiers: Tier[] = [];
  const seenTierNames = new Set<string>();
  const seenModels = new Map<string, string>();
  policyFile.tiers.forEach((tier, index) => {
    if (seenTierNames.has(tier.name))
      problems.push(`tiers.${String(index)}.name: "${tier.name}" is used twice`);
    seenTierNames.add(tier.name);
    const models: ModelRef[] = [];
    tier.models.forEach((text, modelIndex) => {
      const ref = model(text, `tiers.${String(index)}.models.${String(modelIndex)}`);
      if (ref === null) return;
      const key = formatModel(ref);
      const earlier = seenModels.get(key);
      if (earlier !== undefined) {
        problems.push(
          `tiers: ${key} is in both "${earlier}" and "${tier.name}"; a model has one tier`,
        );
      }
      seenModels.set(key, tier.name);
      if (!prices.has(key))
        problems.push(`tiers: ${key} has no row in prices.yaml, so no switch to it can be priced`);
      models.push(ref);
    });
    tiers.push({ name: tier.name, rank: index, models });
  });

  function tierNamed(name: string, field: string): Tier | null {
    const tier = tiers.find((candidate) => candidate.name === name);
    if (tier === undefined) {
      problems.push(
        `${field}: unknown tier "${name}"; tiers are ${tiers.map((t) => `"${t.name}"`).join(", ")}`,
      );
      return null;
    }
    return tier;
  }

  const startTier = tierNamed(policyFile.start.tier, "start.tier");
  tierNamed(policyFile.rules["FLOOR-SENSITIVE"].min_tier, "rules.FLOOR-SENSITIVE.min_tier");
  tierNamed(policyFile.rules["CEILING-TASK"].max_tier, "rules.CEILING-TASK.max_tier");

  const offModel = model(policyFile.off_model, "off_model");
  if (offModel !== null && !tiers.some((tier) => tier.models.some((m) => sameModel(m, offModel)))) {
    problems.push(
      `off_model: ${formatModel(offModel)} is not in any tier, so it is not an allowed model`,
    );
  }

  const failures = policyFile.rules["STEP-UP-FAILURES"];
  if (failures.failing_test_turns > failures.within_turns) {
    problems.push(
      `rules.STEP-UP-FAILURES: failing_test_turns (${String(failures.failing_test_turns)}) cannot exceed ` +
        `within_turns (${String(failures.within_turns)}); the rule could never fire`,
    );
  }
  const repeat = policyFile.rules["STEP-UP-REPEAT"];
  if (repeat.same_region_edits > repeat.within_turns) {
    problems.push(
      `rules.STEP-UP-REPEAT: same_region_edits (${String(repeat.same_region_edits)}) cannot exceed ` +
        `within_turns (${String(repeat.within_turns)}); the rule could never fire`,
    );
  }

  if (problems.length > 0 || startTier === null || offModel === null) {
    throw new PolicyError(where, problems);
  }
  return {
    version: policyFile.version,
    pricesVersion: pricesFile.version,
    engine: policyFile.engine,
    tiers,
    start: { tier: startTier, effort: policyFile.start.effort },
    offModel,
    rules: policyFile.rules,
    prices,
    sha256,
  };
}

/** The tier a model belongs to, or undefined if the policy does not allow it. */
export function tierOf(policy: Policy, model: ModelRef): Tier | undefined {
  return policy.tiers.find((tier) => tier.models.some((m) => sameModel(m, model)));
}

/** The tier with this name. Only for names the loader has already checked. */
export function tierByName(policy: Policy, name: string): Tier {
  const tier = policy.tiers.find((candidate) => candidate.name === name);
  if (tier === undefined) throw new Error(`Tier "${name}" is not in policy ${policy.version}.`);
  return tier;
}

/** Price row of an allowed model. The loader guarantees every tier model has one. */
export function priceOf(policy: Policy, model: ModelRef): ModelPrice {
  const price = policy.prices.get(formatModel(model));
  if (price === undefined)
    throw new Error(`No price for ${formatModel(model)} in prices ${policy.pricesVersion}.`);
  return price;
}
