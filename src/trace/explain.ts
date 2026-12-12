/**
 * Explain one decision record in the three answers the final interview asks for (brief: "which
 * model ran, why, and what staying on the previous model would have cost"). Pure: reads only the
 * record and the policy's prices. scripts/explain-decision.ts finds and prints records.
 *
 * Every number printed comes from the record itself (`estimate`, made before the call) or from the
 * provider's reported usage (`actual`) priced at prices.yaml. Nothing is re-estimated here.
 */
import type { CallEstimate } from "../cost/estimator";
import { referenceCostUsd } from "../cost/estimator";
import type { Policy } from "../policy/load";
import { priceOf, tierOf } from "../policy/load";
import type { ModelRef } from "../types";
import { formatModel, sameModel } from "../types";
import type { DecisionRecord } from "./schema";

const usd = (n: number) => `$${n.toFixed(6)}`;

function describeEstimate(e: CallEstimate): string {
  return `${usd(e.usd.total)} (${e.cache}${e.coldReason === null ? "" : `, ${e.coldReason}`}: ${String(e.tokens.cacheRead)} cached + ${String(e.tokens.coldInput)} cold input + ${String(e.tokens.output)} output tokens)`;
}

export function explainRecord(r: DecisionRecord, policy: Policy): string {
  const out: string[] = [
    `Decision ${r.sessionId} #${String(r.seq)} (${r.ts}, schema v${String(r.schemaVersion)})`,
  ];

  // 1. Which model ran.
  if (r.chosen === null) {
    out.push(`1. Which model ran: none. The route failed: ${r.error ?? "no reason recorded"}.`);
  } else {
    const chosen: ModelRef = { provider: r.chosen.provider, id: r.chosen.id };
    const tier = tierOf(policy, chosen)?.name ?? "not in this policy";
    const answered =
      r.dispatched === null
        ? "no answer was observed"
        : sameModel({ provider: r.dispatched.provider, id: r.dispatched.model }, chosen)
          ? "the provider answer names the same model"
          : `Pi names ${r.dispatched.provider}/${r.dispatched.model} as the answering model${r.outcome === "completed" ? " (MISMATCH: the route did not take effect)" : " (expected when Pi rejects a route, F4)"}`;
    out.push(
      `1. Which model ran: ${formatModel(chosen)} (${tier}), effort ${r.chosen.thinkingLevel}; ${answered}. Outcome: ${r.outcome}${r.error === null ? "" : ` (${r.errorClass ?? "error"}: ${r.error})`}.`,
    );
  }

  // 2. Why.
  const s = r.policy.state;
  const advice =
    r.engine.output === null
      ? r.engine.error === null
        ? "no engine advice"
        : `engine failed (${r.engine.error})`
      : `engine ${r.engine.name} advised ${r.engine.output.tier} at ${r.engine.output.thinkingLevel} by ${r.engine.output.rule} (confidence ${String(r.engine.output.confidence)}): ${r.engine.output.why}`;
  out.push(
    `2. Why: rule ${r.policy.rule ?? "none"}: ${r.policy.why ?? "-"}` +
      (r.policy.blockedBy.length === 0 ? "" : ` Held back by: ${r.policy.blockedBy.join(", ")}.`),
    `   Advice: ${advice}.`,
    `   State read: mode ${r.policy.mode.kind}, call reason ${r.engine.inputs.reason}, previous ${r.previous === null ? "none" : formatModel(r.previous)} (tier ${s.currentTier ?? "-"}), cache ${s.cacheCold === null ? "warm" : `cold (${s.cacheCold})`}, switches so far ${String(s.task.switches)}, task reference cost ${usd(s.task.referenceCostUsd)}${s.coolingDown.length === 0 ? "" : `, resting: ${s.coolingDown.join(", ")}`}.`,
  );

  // 3. What staying would have cost.
  const e = r.estimate;
  if (e === null) {
    out.push("3. Staying: no estimate in this record (the previous model is not in this policy).");
  } else {
    const shape = `${String(e.shape.prefixTokens)} prefix + ${String(e.shape.newInputTokens)} new input + ${String(e.shape.expectedOutputTokens)} expected output tokens (sources: ${e.shapeSource.prefixTokens}, ${e.shapeSource.newInputTokens}, ${e.shapeSource.expectedOutputTokens})`;
    const stayLabel =
      r.previous === null
        ? `the start model ${formatModel(e.current)} (no previous model: first call or a retry after a failed call, F10)`
        : formatModel(e.current);
    out.push(
      `3. Staying on ${stayLabel}: estimated ${describeEstimate(e.stay)}, before the call. Call shape: ${shape}.`,
    );
    const chosen = r.chosen === null ? null : { provider: r.chosen.provider, id: r.chosen.id };
    if (chosen !== null && !sameModel(chosen, e.current)) {
      const sw = e.switches.find((x) => sameModel(x.switchTo.model, chosen));
      if (sw !== undefined) {
        const ratio =
          e.stay.usd.total === 0
            ? "n/a"
            : `${(sw.switchTo.usd.total / e.stay.usd.total).toFixed(2)}×`;
        out.push(
          `   Chosen ${formatModel(chosen)} instead: estimated ${describeEstimate(sw.switchTo)}; ${sw.extraNowUsd >= 0 ? `${usd(sw.extraNowUsd)} dearer` : `${usd(-sw.extraNowUsd)} cheaper`} on this call (${ratio} the stay); pays back ${sw.paysBackWithinCalls === null ? "never (not cheaper per later call)" : sw.paysBackWithinCalls === 0 ? "at once" : `after ${String(sw.paysBackWithinCalls)} later calls`}.`,
        );
      }
    } else {
      for (const sw of e.switches) {
        out.push(
          `   Not taken: ${formatModel(sw.switchTo.model)} would have cost ${describeEstimate(sw.switchTo)}; pays back ${sw.paysBackWithinCalls === null ? "never" : sw.paysBackWithinCalls === 0 ? "at once" : `after ${String(sw.paysBackWithinCalls)} later calls`}.`,
        );
      }
    }
    out.push(
      `   What switching loses here: ${r.loses.length === 0 ? "nothing (no switch)" : r.loses.join(", ")}.`,
    );
  }

  // Reported usage, so the estimate can be checked.
  if (r.actual !== null && r.chosen !== null && r.outcome === "completed") {
    const chosen = { provider: r.chosen.provider, id: r.chosen.id };
    const a = r.actual;
    const ref =
      tierOf(policy, chosen) === undefined
        ? "no price row"
        : usd(referenceCostUsd(priceOf(policy, chosen), a));
    out.push(
      `Reported: ${String(a.cacheRead)} cached + ${String(a.uncachedInput + a.cacheWrite)} cold input + ${String(a.output)} output tokens; reference cost ${ref}; Pi catalog cost ${usd(a.piCatalogCostUsd.total)}; ${r.requestDurationMs === null ? "" : `${String(r.requestDurationMs)} ms`}.`,
    );
  } else {
    out.push(
      `Reported: no usage (outcome ${r.outcome}), so the estimate cannot be checked on this call.`,
    );
  }
  return out.join("\n");
}
