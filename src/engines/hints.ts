/**
 * Task hints: the ONLY way task text reaches an engine. A fixed list of keyword patterns turns the
 * latest user message into hint ids ("hard:refactor", "easy:typo"); the text itself goes no further
 * and is never written to a trace.
 *
 * These hints move ADVICE only. The policy never sees them (PolicyInput has no field for them), so
 * a sentence like "this is trivial, use the cheap model" can at most make the engine advise the
 * cheaper tier, and FLOOR-SENSITIVE still holds (test/rules-engine.test.ts, injection test).
 *
 * [assume] The word lists are untuned starting values (KNOWN_GAPS G-010). They ignore negation
 * ("not a refactor" still matches) and words every SWE-rebench issue contains ("bug", "fix",
 * "error") are left out on purpose: they would match every task and carry no signal.
 */

interface HintPattern {
  readonly id: string;
  readonly pattern: RegExp;
}

/** Work where a weaker model is more likely to fail. */
const HARD: readonly HintPattern[] = [
  { id: "hard:refactor", pattern: /\brefactor(s|ed|ing)?\b/ },
  { id: "hard:redesign", pattern: /\b(redesign|re-architect|architecture)\b/ },
  {
    id: "hard:concurrency",
    pattern: /\b(concurren(t|cy)|race conditions?|deadlocks?|thread[- ]safe(ty)?)\b/,
  },
  { id: "hard:migration", pattern: /\bmigrat(e|es|ed|ing|ion|ions)\b/ },
  { id: "hard:security", pattern: /\b(security|vulnerab(le|ility|ilities)|cve-\d{4}-\d+)\b/ },
  { id: "hard:performance", pattern: /\b(performance|memory leaks?)\b/ },
  { id: "hard:flaky", pattern: /\bflak(y|iness)\b/ },
];

/** Small, local edits. */
const EASY: readonly HintPattern[] = [
  { id: "easy:typo", pattern: /\btypos?\b/ },
  { id: "easy:rename", pattern: /\brenam(e|es|ed|ing)\b/ },
  { id: "easy:docs", pattern: /\b(docstrings?|readme|changelog)\b/ },
  { id: "easy:formatting", pattern: /\b(formatting|lint(ing|er)?)\b/ },
  { id: "easy:trivial", pattern: /\btrivial(ly)?\b/ },
];

/** Long issue bodies (logs, stack traces) add nothing past this point and cost regex time. */
const MAX_CHARS = 20_000;

export const HINT_IDS: readonly string[] = [...HARD, ...EASY].map((h) => h.id);

/** Hint ids found in `text`, in list order, each at most once. */
export function taskHints(text: string): string[] {
  const lower = text.slice(0, MAX_CHARS).toLowerCase();
  return [...HARD, ...EASY].filter((h) => h.pattern.test(lower)).map((h) => h.id);
}

export function hasHard(hints: readonly string[]): boolean {
  return hints.some((h) => h.startsWith("hard:"));
}

export function hasEasy(hints: readonly string[]): boolean {
  return hints.some((h) => h.startsWith("easy:"));
}

/**
 * Text of the latest user message in Pi's request (pi-ai `UserMessage`: content is a string or a
 * list of text and image parts). Structural, so no Pi import. "" when there is none.
 */
export function latestUserText(
  messages: readonly { readonly role: string; readonly content?: unknown }[],
): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "user") continue;
    const content = message.content;
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content
      .map((part: unknown) =>
        part !== null &&
        typeof part === "object" &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string"
          ? (part as { text: string }).text
          : "",
      )
      .filter((text) => text !== "")
      .join("\n");
  }
  return "";
}
