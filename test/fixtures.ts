import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import type { Policy } from "../src/policy/load";
import { parsePolicy } from "../src/policy/load";
import type { AssistantResult, RouteRequestInput } from "../src/session";
import type { TraceRecord } from "../src/trace/schema";
import type { TraceSink } from "../src/trace/writer";
import type { ModelRef } from "../src/types";
import { formatModel } from "../src/types";

export const OPUS: ModelRef = { provider: "anthropic", id: "claude-opus-5-5" };
export const SONNET: ModelRef = { provider: "anthropic", id: "claude-sonnet-5-5" };

export function routeInput(overrides: Partial<RouteRequestInput> = {}): RouteRequestInput {
  return {
    reason: "user",
    requestedThinkingLevel: "medium",
    previous: null,
    contextTokens: 1200,
    contextTokensSource: "pi_context_usage",
    messageCount: 2,
    taskHints: [],
    ...overrides,
  };
}

/**
 * The shipped policy.yaml rules with two Anthropic models whose prices make the arithmetic easy:
 * economy = SONNET (the start model), frontier = OPUS (floor tier and off model).
 */
export function testPolicy(): Policy {
  const dir = join(import.meta.dirname, "..", "policy");
  const policy = parse(readFileSync(join(dir, "policy.yaml"), "utf8")) as Record<string, unknown>;
  const prices = parse(readFileSync(join(dir, "prices.yaml"), "utf8")) as Record<string, unknown>;
  policy["tiers"] = [
    { name: "economy", models: [formatModel(SONNET)] },
    { name: "frontier", models: [formatModel(OPUS)] },
  ];
  policy["off_model"] = formatModel(OPUS);
  const row = (input: number, output: number, read: number, write: number) => ({
    billing: "list_price",
    input,
    output,
    cache_read: read,
    cache_write: write,
    cache_ttl_seconds: 300,
    context_window: 1_000_000,
    checked: "2026-12-11",
    source: "https://example.com/test-only",
    evidence: {
      input: "assume",
      output: "assume",
      cache_read: "assume",
      cache_write: "assume",
      cache_ttl_seconds: "assume",
    },
  });
  prices["models"] = {
    [formatModel(OPUS)]: row(4, 20, 0.2, 5),
    [formatModel(SONNET)]: row(2, 10, 0.1, 2.5),
  };
  return parsePolicy({ policyText: stringify(policy), pricesText: stringify(prices) });
}

export class MemorySink implements TraceSink {
  readonly records: TraceRecord[] = [];
  write(record: TraceRecord): Promise<void> {
    this.records.push(record);
    return Promise.resolve();
  }
}

export class FakeClock {
  constructor(public ms = Date.UTC(2026, 11, 8, 12, 0, 0)) {}
  readonly now = (): number => this.ms;
  advance(seconds: number): void {
    this.ms += seconds * 1000;
  }
}

export function assistantResult(overrides: Partial<AssistantResult> = {}): AssistantResult {
  return {
    provider: OPUS.provider,
    model: OPUS.id,
    thinkingLevel: "medium",
    stopReason: "stop",
    usage: {
      input: 300,
      output: 500,
      cacheRead: 60_000,
      cacheWrite: 0,
      reasoning: 200,
      cost: { input: 0.0012, output: 0.01, cacheRead: 0.012, cacheWrite: 0, total: 0.0232 },
    },
    ...overrides,
  };
}
