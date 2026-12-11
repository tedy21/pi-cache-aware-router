/**
 * FAILOVER error classes (plan T21b, from the 10x free-keys guide):
 *   too_large     413 / context too long: retrying the same model cannot help, so move at once
 *   rate_limited  429 / quota: Pi backs off and retries; the retry goes to the next model or key
 *   auth          401 / 403 / no credentials: this route cannot work in this session
 *   overloaded    500 / 502 / 503 / 504 / timeouts: retry, then move (errors_before_cooldown)
 *   other         anything else: same as overloaded
 *
 * Pi gives the router only the failed message's `stopReason` and `errorMessage` text (virtual-models
 * `request.failed`), not an HTTP status, so the class is read from the text. Order matters: a 413
 * message that also says "limit" is too_large, not rate_limited. Heuristic, tested on the message
 * shapes we have seen or that the providers document; unknown text falls to `other`.
 */
export const ERROR_CLASSES = ["too_large", "rate_limited", "auth", "overloaded", "other"] as const;
export type ErrorClass = (typeof ERROR_CLASSES)[number];

const PATTERNS: readonly (readonly [Exclude<ErrorClass, "other">, RegExp])[] = [
  [
    "too_large",
    /\b413\b|(request|payload|entity)( entity)? too large|context[ _-]?(length|window)|maximum context|too many (input )?tokens|prompt is too long|exceeds? the (maximum|token)/i,
  ],
  [
    "rate_limited",
    /\b429\b|rate[ _-]?limit|too many requests|quota|resource[ _-]?exhausted|requests per (minute|day)/i,
  ],
  [
    "auth",
    /\b40[13]\b|unauthori[sz]ed|forbidden|permission[ _-]?denied|invalid (api )?key|api key not valid|no (api key|credentials)|authentication/i,
  ],
  [
    "overloaded",
    /\b50[0-4]\b|overloaded|unavailable|bad gateway|gateway time-?out|timed? ?out|internal (server )?error|upstream|try again later/i,
  ],
];

/** Class of a failed provider call from Pi's error text. */
export function classifyError(errorMessage: string | null | undefined): ErrorClass {
  const text = errorMessage ?? "";
  for (const [errorClass, pattern] of PATTERNS) {
    if (pattern.test(text)) return errorClass;
  }
  return "other";
}
