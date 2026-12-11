/**
 * POLICY.md must match the policy file and the code (rubric: "every rule in POLICY.md matches the
 * code"): same version, same rule ids, same settings, same allowed models.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { RULE_IDS } from "../src/policy/decide";
import { loadPolicy } from "../src/policy/load";
import { formatModel } from "../src/types";

const ROOT = join(import.meta.dirname, "..");
const DOC = readFileSync(join(ROOT, "POLICY.md"), "utf8");
const POLICY = loadPolicy(join(ROOT, "policy"));
const RAW = parse(readFileSync(join(ROOT, "policy", "policy.yaml"), "utf8")) as {
  rules: Record<string, Record<string, unknown>>;
};

/** The text under `### ID` up to the next heading. */
function section(id: string): string {
  const start = DOC.indexOf(`\n### ${id}\n`);
  if (start === -1) return "";
  const rest = DOC.slice(start + 1);
  const end = rest.slice(4).search(/\n##/);
  return end === -1 ? rest : rest.slice(0, end + 4);
}

describe("POLICY.md matches policy.yaml and the code", () => {
  it("states the policy and prices versions in force", () => {
    expect(DOC).toContain(`**Version:** ${POLICY.version}`);
    expect(DOC).toContain(`**Prices:** ${POLICY.pricesVersion}`);
  });

  it("has one section per rule id the code can report, and no other", () => {
    const headings = [...DOC.matchAll(/^### (\S+)$/gm)].map((m) => m[1]);
    expect([...headings].sort()).toEqual([...RULE_IDS].sort());
  });

  it("lists every setting of every rule with the value in policy.yaml", () => {
    for (const [id, params] of Object.entries(RAW.rules)) {
      const text = section(id);
      for (const [key, value] of Object.entries(params)) {
        const shown = Array.isArray(value) ? `[${value.join(", ")}]` : String(value);
        expect(text, `${id}.${key}`).toContain(`\`${key}: ${shown}\``);
      }
    }
  });

  it("lists every allowed model, the start tier and the off model", () => {
    for (const tier of POLICY.tiers) {
      for (const model of tier.models)
        expect(DOC).toContain(`| ${tier.name} | \`${formatModel(model)}\``);
    }
    expect(DOC).toContain(
      `starts on **${POLICY.start.tier.name}** at effort **${POLICY.start.effort}**`,
    );
    expect(DOC).toContain(`**\`${formatModel(POLICY.offModel)}\`**`);
  });
});
