/**
 * `/route` (BRIEF R7): parsing and plain-words text. No Pi imports; index.ts registers the command.
 *
 *   /route                  explain the latest decisions and the current mode
 *   /route off              routing off: every call goes to the policy's off_model (configuration A)
 *   /route on               routing back on
 *   /route pin <provider/model>   every call goes to that allowed model
 *   /route receipt          write the receipt for this task now and show it
 *
 * OFF and PIN still cannot go below FLOOR-SENSITIVE (decide.ts); the explanation says so when the
 * floor wins.
 */
import { ConfigError, parseModelRef } from "../config";
import type { RouteMode } from "../policy/decide";
import type { Policy } from "../policy/load";
import { tierOf } from "../policy/load";
import { modeText } from "../receipt";
import type { DecisionRecord } from "../trace/schema";
import { formatModel } from "../types";

export type RouteCommand =
  | { readonly kind: "status" }
  | { readonly kind: "set"; readonly mode: RouteMode }
  | { readonly kind: "receipt" }
  | { readonly kind: "help" }
  | { readonly kind: "error"; readonly message: string };

export const ROUTE_USAGE =
  "Usage: /route | /route off | /route on | /route pin <provider/model> | /route receipt";

export function parseRouteArgs(args: string, policy: Policy): RouteCommand {
  const words = args
    .trim()
    .split(/\s+/)
    .filter((w) => w !== "");
  const [verb = "", ...rest] = words;
  switch (verb.toLowerCase()) {
    case "":
    case "status":
      return rest.length === 0 ? { kind: "status" } : usageError(args);
    case "off":
      return rest.length === 0 ? { kind: "set", mode: { kind: "off" } } : usageError(args);
    case "on":
    case "auto":
      return rest.length === 0 ? { kind: "set", mode: { kind: "auto" } } : usageError(args);
    case "receipt":
      return rest.length === 0 ? { kind: "receipt" } : usageError(args);
    case "help":
      return { kind: "help" };
    case "pin": {
      if (rest.length !== 1 || rest[0] === undefined) return usageError(args);
      try {
        const model = parseModelRef(rest[0]);
        if (tierOf(policy, model) === undefined) {
          return {
            kind: "error",
            message: `${formatModel(model)} is not an allowed model. Allowed: ${allowedModels(policy)}.`,
          };
        }
        return { kind: "set", mode: { kind: "pin", model } };
      } catch (error) {
        if (error instanceof ConfigError) return { kind: "error", message: error.message };
        throw error;
      }
    }
    default:
      return usageError(args);
  }
}

/** What `/route off|on|pin` answers. */
export function describeModeChange(mode: RouteMode, policy: Policy): string {
  switch (mode.kind) {
    case "off":
      return `Routing is off: every call now goes to ${formatModel(policy.offModel)} (configuration A). FLOOR-SENSITIVE still applies. /route on turns it back on.`;
    case "pin":
      return `Routing is pinned: every call now goes to ${formatModel(mode.model)}. FLOOR-SENSITIVE still applies. /route on turns routing back on.`;
    case "auto":
      return `Routing is on: engine ${policy.engine} advises, policy ${policy.version} decides.`;
  }
}

/** `/route`: the mode, the task counters, and the latest decisions in plain words. */
export function explainDecisions(
  records: readonly DecisionRecord[],
  mode: RouteMode,
  policy: Policy,
  latest = 5,
): string {
  const head = `Routing ${modeText(mode)} · policy ${policy.version} · engine ${policy.engine}`;
  if (records.length === 0) return `${head}\nNo routed calls yet in this task.`;
  const switches = records.filter((r) => r.switched).length;
  const lines = records.slice(-latest).map((r) => {
    if (r.chosen === null) {
      return `#${String(r.seq)} no model: ${r.error ?? "route failed"}`;
    }
    const model = `${r.chosen.provider}/${r.chosen.id} (${r.chosen.thinkingLevel})`;
    const advice =
      r.engine.output === null
        ? r.engine.error === null
          ? ""
          : ` [engine failed: ${r.engine.error}]`
        : ` [engine advised ${r.engine.output.tier}, ${r.engine.output.rule}, confidence ${String(r.engine.output.confidence)}]`;
    const held =
      r.policy.blockedBy.length === 0 ? "" : ` (held back by ${r.policy.blockedBy.join(", ")})`;
    const result = r.outcome === "completed" ? "" : ` → ${r.outcome}`;
    return `#${String(r.seq)} ${r.switched ? "SWITCH to" : "on"} ${model} by ${r.policy.rule ?? "?"}${held}: ${r.policy.why ?? ""}${advice}${result}`;
  });
  return [
    head,
    `${String(records.length)} calls, ${String(switches)} switches. Latest ${String(lines.length)}:`,
    ...lines,
  ].join("\n");
}

function allowedModels(policy: Policy): string {
  return policy.tiers
    .flatMap((t) => t.models.map((m) => `${formatModel(m)} (${t.name})`))
    .join(", ");
}

function usageError(args: string): RouteCommand {
  return { kind: "error", message: `Unknown /route arguments "${args.trim()}". ${ROUTE_USAGE}` };
}
