import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { ConfigError } from "../src/config";
import {
  loadPolicy,
  parsePolicy,
  PolicyError,
  priceOf,
  tierByName,
  tierOf,
} from "../src/policy/load";

const POLICY_DIR = join(import.meta.dirname, "..", "policy");
const POLICY_TEXT = readFileSync(join(POLICY_DIR, "policy.yaml"), "utf8");
const PRICES_TEXT = readFileSync(join(POLICY_DIR, "prices.yaml"), "utf8");

const HYDROGEN = { provider: "google", id: "gemini-4-hydrogen" };
const LIGHTNING = { provider: "openrouter", id: "nvidia/nemotron-3.5-lightning:free" };

type Tree = Record<string, unknown>;

/** Parse the shipped files, let the test change them, and return the problems the loader reports. */
function problemsAfter(change: (policy: Tree, prices: Tree) => void): string[] {
  const policy = parse(POLICY_TEXT) as Tree;
  const prices = parse(PRICES_TEXT) as Tree;
  change(policy, prices);
  try {
    parsePolicy({ policyText: stringify(policy), pricesText: stringify(prices) });
  } catch (error) {
    if (error instanceof PolicyError) return [...error.problems];
    throw error;
  }
  throw new Error("expected the policy to be rejected");
}

function child(tree: Tree, key: string | number): Tree {
  const value = (tree as Record<string | number, unknown>)[key];
  if (value === null || typeof value !== "object") throw new Error(`no object at ${String(key)}`);
  return value as Tree;
}

/** One rule's parameters, e.g. rule(policy, "COOLDOWN"). */
function rule(policy: Tree, id: string): Tree {
  return child(child(policy, "rules"), id);
}

/** One price row, e.g. price(prices, "google/gemini-4-hydrogen"). */
function price(prices: Tree, model: string): Tree {
  return child(child(prices, "models"), model);
}

function tier(policy: Tree, index: number): Tree {
  return child(child(policy, "tiers"), index);
}

describe("the shipped policy (policy/policy.yaml + prices.yaml)", () => {
  const policy = loadPolicy(POLICY_DIR);

  it("loads, with tiers cheapest first", () => {
    expect(policy.version).toBe("1.0.0");
    expect(policy.engine).toBe("rules");
    expect(policy.tiers.map((tier) => [tier.name, tier.rank])).toEqual([
      ["economy", 0],
      ["frontier", 1],
    ]);
    expect(policy.start.tier.name).toBe("economy");
    expect(policy.offModel).toEqual(HYDROGEN);
  });

  it("resolves tiers and prices for allowed models only", () => {
    expect(tierOf(policy, HYDROGEN)?.name).toBe("frontier");
    expect(tierOf(policy, LIGHTNING)?.name).toBe("economy");
    expect(tierOf(policy, { provider: "anthropic", id: "claude-opus-5-5" })).toBeUndefined();
    expect(tierByName(policy, "frontier").models).toEqual([HYDROGEN]);
    expect(priceOf(policy, HYDROGEN)).toMatchObject({ input: 1.5, output: 7.5, cache_read: 0.075 });
  });

  it("keeps the brief's price gap: A at least 3x B on input and output", () => {
    const a = priceOf(policy, HYDROGEN);
    const b = priceOf(policy, LIGHTNING);
    expect(a.input / b.input).toBeGreaterThanOrEqual(3);
    expect(a.output / b.output).toBeGreaterThanOrEqual(3);
  });

  it("fingerprints both files, so a frozen policy can be proven unchanged", () => {
    expect(policy.sha256).toMatch(/^[0-9a-f]{64}$/);
    const again = parsePolicy({ policyText: POLICY_TEXT, pricesText: PRICES_TEXT });
    expect(again.sha256).toBe(policy.sha256);
    const edited = parsePolicy({
      policyText: `${POLICY_TEXT}\n# comment`,
      pricesText: PRICES_TEXT,
    });
    expect(edited.sha256).not.toBe(policy.sha256);
  });
});

describe("shape errors are rejected with a clear message", () => {
  it("is a ConfigError, naming the file and every problem", () => {
    let caught: unknown;
    try {
      parsePolicy({ policyText: "version: 1", pricesText: PRICES_TEXT, policyName: "p.yaml" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as Error).message).toMatch(/^p\.yaml is invalid \(\d+ problems\):/);
  });

  it("rejects text that is not YAML", () => {
    expect(() => parsePolicy({ policyText: "rules: [unclosed", pricesText: PRICES_TEXT })).toThrow(
      /not valid YAML/,
    );
  });

  it("rejects a rule written twice (the second would silently win)", () => {
    const doubled = POLICY_TEXT.replace(
      "  COOLDOWN:\n    turns: 5\n",
      "  COOLDOWN:\n    turns: 5\n  COOLDOWN:\n    turns: 0\n",
    );
    expect(doubled).not.toBe(POLICY_TEXT);
    expect(() => parsePolicy({ policyText: doubled, pricesText: PRICES_TEXT })).toThrow(
      /not valid YAML: Map keys must be unique/,
    );
  });

  it("rejects a misspelt rule id instead of dropping the floor", () => {
    const problems = problemsAfter((policy) => {
      const r = child(policy, "rules");
      r["FLOOR-SENSITVE"] = r["FLOOR-SENSITIVE"];
      delete r["FLOOR-SENSITIVE"];
    });
    expect(problems).toContain('rules: unknown key "FLOOR-SENSITVE" (misspelt?)');
    expect(problems).toContain('rules: missing "FLOOR-SENSITIVE"');
  });

  it("rejects an engine that does not exist", () => {
    const problems = problemsAfter((policy) => {
      policy["engine"] = "llm";
    });
    expect(problems).toEqual(['engine: must be one of "rules", "logistic"; got "llm"']);
  });

  it("rejects an effort level Pi does not have", () => {
    const problems = problemsAfter((policy) => {
      rule(policy, "FLOOR-SENSITIVE")["min_effort"] = "extreme";
    });
    expect(problems[0]).toMatch(
      /^rules\.FLOOR-SENSITIVE\.min_effort: must be one of "off", .*got "extreme"$/,
    );
  });

  it("rejects numbers out of range, naming the field and the value", () => {
    const problems = problemsAfter((policy) => {
      rule(policy, "STEP-DOWN-CLEAN")["min_confidence"] = 1.5;
      rule(policy, "COOLDOWN")["turns"] = 2.5;
      rule(policy, "CEILING-TASK")["reference_cost_usd"] = 0;
    });
    expect(problems).toEqual([
      "rules.STEP-DOWN-CLEAN.min_confidence: must be <= 1; got 1.5",
      "rules.COOLDOWN.turns: must be integer; got 2.5",
      "rules.CEILING-TASK.reference_cost_usd: must be > 0; got 0",
    ]);
  });

  it("rejects a floor folder written as a path", () => {
    const problems = problemsAfter((policy) => {
      rule(policy, "FLOOR-SENSITIVE")["folders"] = ["payments/", "auth"];
    });
    expect(problems[0]).toMatch(/^rules\.FLOOR-SENSITIVE\.folders\.0: must match pattern/);
  });

  it("rejects a price row with no evidence label", () => {
    const problems = problemsAfter((_policy, prices) => {
      delete child(price(prices, "google/gemini-4-hydrogen"), "evidence")["cache_ttl_seconds"];
    });
    expect(problems).toEqual([
      'models.google/gemini-4-hydrogen.evidence: missing "cache_ttl_seconds"',
    ]);
  });

  it("rejects a semver-less policy version", () => {
    const problems = problemsAfter((policy) => {
      policy["version"] = "1.0";
    });
    expect(problems[0]).toMatch(/^version: must match pattern/);
  });
});

describe("meaning errors are rejected with a clear message", () => {
  it("rejects a floor on a tier that does not exist, listing the real tiers", () => {
    const problems = problemsAfter((policy) => {
      rule(policy, "FLOOR-SENSITIVE")["min_tier"] = "fronteir";
    });
    expect(problems).toEqual([
      'rules.FLOOR-SENSITIVE.min_tier: unknown tier "fronteir"; tiers are "economy", "frontier"',
    ]);
  });

  it("rejects an allowed model with no price (its switches could not be priced)", () => {
    const problems = problemsAfter((_policy, prices) => {
      delete child(prices, "models")["google/gemini-4-hydrogen"];
    });
    expect(problems).toEqual([
      "tiers: google/gemini-4-hydrogen has no row in prices.yaml, so no switch to it can be priced",
    ]);
  });

  it("rejects a model in two tiers", () => {
    const problems = problemsAfter((policy) => {
      tier(policy, 0)["models"] = [
        "openrouter/nvidia/nemotron-3.5-lightning:free",
        "google/gemini-4-hydrogen",
      ];
    });
    expect(problems).toContain(
      'tiers: google/gemini-4-hydrogen is in both "economy" and "frontier"; a model has one tier',
    );
  });

  it("rejects a malformed model id", () => {
    const problems = problemsAfter((policy) => {
      tier(policy, 1)["models"] = ["gemini-4-hydrogen"];
    });
    expect(problems[0]).toMatch(/^tiers\.1\.models\.0: Expected "<provider>\/<model-id>"/);
  });

  it("rejects an off model that is not allowed", () => {
    const problems = problemsAfter((policy) => {
      policy["off_model"] = "anthropic/claude-opus-5-5";
    });
    expect(problems).toEqual([
      "off_model: anthropic/claude-opus-5-5 is not in any tier, so it is not an allowed model",
    ]);
  });

  it("rejects a policy written against other prices", () => {
    const problems = problemsAfter((_policy, prices) => {
      prices["version"] = "2026-12-24";
    });
    expect(problems).toEqual([
      'prices_version: policy.yaml was written against prices "2026-12-09", but prices.yaml is "2026-12-24"',
    ]);
  });

  it("rejects step-up rules that could never fire", () => {
    const problems = problemsAfter((policy) => {
      rule(policy, "STEP-UP-FAILURES")["failing_test_turns"] = 7;
      rule(policy, "STEP-UP-REPEAT")["same_region_edits"] = 9;
    });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(
      /STEP-UP-FAILURES: failing_test_turns \(7\) cannot exceed within_turns \(6\)/,
    );
    expect(problems[1]).toMatch(
      /STEP-UP-REPEAT: same_region_edits \(9\) cannot exceed within_turns \(6\)/,
    );
  });

  it("rejects a cache read dearer than an uncached token", () => {
    const problems = problemsAfter((_policy, prices) => {
      price(prices, "google/gemini-4-hydrogen")["cache_read"] = 2;
    });
    expect(problems[0]).toMatch(/cache_read \(2\) is dearer than input \(1\.5\)/);
  });

  it("rejects a cache write below the input price (a cold prefix would look free)", () => {
    const problems = problemsAfter((_policy, prices) => {
      price(prices, "google/gemini-4-hydrogen")["cache_write"] = 0;
    });
    expect(problems[0]).toMatch(/cache_write \(0\) is below input \(1\.5\)/);
  });

  it("reports several problems at once", () => {
    const problems = problemsAfter((policy) => {
      policy["start"] = { tier: "premium", effort: "medium" };
      policy["off_model"] = "openai/gpt-6-luna";
    });
    expect(problems).toHaveLength(2);
  });
});
