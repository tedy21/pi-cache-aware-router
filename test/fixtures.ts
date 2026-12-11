import type { AssistantResult } from "../src/session";
import type { TraceRecord } from "../src/trace/schema";
import type { TraceSink } from "../src/trace/writer";
import type { ModelRef, RouteInput } from "../src/types";

export const OPUS: ModelRef = { provider: "anthropic", id: "claude-opus-5-5" };
export const SONNET: ModelRef = { provider: "anthropic", id: "claude-sonnet-5-5" };

export function routeInput(
  overrides: Partial<Omit<RouteInput, "secondsSinceLastRequestStart" | "signals">> = {},
): Omit<RouteInput, "secondsSinceLastRequestStart" | "signals"> {
  return {
    reason: "user",
    requestedThinkingLevel: "medium",
    previous: null,
    contextTokens: 1200,
    messageCount: 2,
    ...overrides,
  };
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
