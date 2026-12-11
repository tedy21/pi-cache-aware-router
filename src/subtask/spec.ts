/**
 * Sub-task routing, the second routing level (BRIEF R4/R5, plan T24).
 *
 * The parent model writes a spec; the router picks the sub-task's model with the same policy; a
 * child `pi` process runs the spec with a FRESH context: the spec below is everything it sees.
 * This is the only place the router assembles context (R5): between LLM calls it never edits a
 * request (G6), here it writes a new one from the spec and nothing else.
 *
 * What each level costs and keeps (DESIGN.md "Routing levels"):
 * - per call: same conversation; a model change may lose the prompt cache and reasoning blocks.
 * - sub-task: a new conversation; the child starts with a cold cache by construction, the parent's
 *   context and cache are untouched, and the child knows only what the spec says.
 */
import { createHash } from "node:crypto";

export interface SubtaskSpec {
  /** What to do, in one or two sentences. */
  readonly goal: string;
  /** Facts the sub-task needs. The child knows nothing else about the parent's conversation. */
  readonly context: string;
  /** Paths the sub-task should read or change. Also checked against FLOOR-SENSITIVE folders. */
  readonly files: readonly string[];
  /** What to return. */
  readonly deliverable: string;
  /** Default true: only read, grep, find, ls. False adds bash, edit and write. */
  readonly readOnly: boolean;
}

export const READ_ONLY_TOOLS = ["read", "grep", "find", "ls"] as const;
export const ALL_TOOLS = ["read", "grep", "find", "ls", "bash", "edit", "write"] as const;

/** Longest text kept per field in the trace; the sha256 covers the full spec. */
export const TRACE_FIELD_CHARS = 4000;

/** The child's whole prompt. Deterministic: the same spec gives the same bytes (and sha256). */
export function renderSpec(spec: SubtaskSpec): string {
  const files =
    spec.files.length === 0 ? "(none named)" : spec.files.map((f) => `- ${f}`).join("\n");
  return [
    "You are running a sub-task with a fresh context. Everything you know about it is below; you",
    "cannot see the conversation that created it. Work only toward the goal, then reply with the",
    "deliverable and nothing else.",
    "",
    "## Goal",
    spec.goal.trim(),
    "",
    "## Context",
    spec.context.trim() === "" ? "(none given)" : spec.context.trim(),
    "",
    "## Files",
    files,
    "",
    "## Deliverable",
    spec.deliverable.trim(),
    "",
    spec.readOnly
      ? "You may read files but must not change anything."
      : "You may change the files named above.",
  ].join("\n");
}

export function specSha256(prompt: string): string {
  return createHash("sha256").update(prompt).digest("hex");
}

/** Pi's own estimate is chars/4 (estimateTokens); the spec is all the child's input besides Pi's system prompt. */
export function specTokens(prompt: string): number {
  return Math.ceil(prompt.length / 4);
}

const cap = (text: string) =>
  text.length <= TRACE_FIELD_CHARS
    ? text
    : `${text.slice(0, TRACE_FIELD_CHARS)}… [${String(text.length)} chars]`;

/** The spec as recorded in the trace: the written context is the thing to audit (rubric R5). */
export function traceSpec(spec: SubtaskSpec, prompt: string) {
  return {
    goal: cap(spec.goal),
    context: cap(spec.context),
    files: spec.files,
    deliverable: cap(spec.deliverable),
    readOnly: spec.readOnly,
    promptChars: prompt.length,
    sha256: specSha256(prompt),
  };
}
