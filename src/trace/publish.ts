/**
 * The held-out Best records as published in traces/heldout/Best/ (FINAL deliverable 6: one record
 * per decision, with the task outcome). The router cannot know the task outcome while it writes a
 * record: Harbor's verifier runs after Pi has stopped. So the outcome is joined here, from the same
 * attempt's harbor-result.json. Every other field is the router's own record, unchanged.
 */
import type { HarborResult } from "../results/compute";
import type { TraceRecord } from "./schema";

export interface TaskOutcome {
  readonly task: string;
  readonly passed: boolean;
  /** Harbor's verifier reward; null when the verifier gave none. */
  readonly reward: number | null;
  readonly exception: string | null;
  /** The attempt folder the record and the reward come from. */
  readonly source: string;
}

export function withTaskOutcome(
  jsonl: string,
  task: string,
  harbor: HarborResult,
  source: string,
): string {
  const taskOutcome: TaskOutcome = {
    task,
    passed: harbor.reward !== null && harbor.reward >= 1,
    reward: harbor.reward,
    exception: harbor.exception,
    source,
  };
  return jsonl
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const record = JSON.parse(line) as TraceRecord;
      return `${JSON.stringify(record.type === "decision" ? { ...record, taskOutcome } : record)}\n`;
    })
    .join("");
}
