/**
 * Per-model state behind two rules, kept as immutable maps so the policy stays a pure function:
 * - FAILOVER: errors in a row; the model rests after one 413/429/auth error, or after
 *   `errors_before_cooldown` other errors (see recordHealth).
 * - LATENCY-TARGET: calls in a row slower than `median_call_seconds`; after `misses_in_a_row` the
 *   model is skipped for step-ups for `skip_minutes`.
 * Keys are "provider/model-id". Times are milliseconds since the epoch.
 */
import type { ModelRef } from "../types";
import { formatModel } from "../types";
import type { ErrorClass } from "./errors";
import type { Policy } from "./load";

export interface ModelTrack {
  readonly inARow: number;
  /** Until when the model is held back; null = not held back. */
  readonly heldUntilMs: number | null;
}

export type Tracks = ReadonlyMap<string, ModelTrack>;

const FRESH: ModelTrack = { inARow: 0, heldUntilMs: null };

function update(
  tracks: Tracks,
  model: ModelRef,
  bad: boolean,
  threshold: number,
  holdMs: number,
  nowMs: number,
): Tracks {
  const key = formatModel(model);
  const before = tracks.get(key) ?? FRESH;
  const inARow = bad ? before.inARow + 1 : 0;
  const heldUntilMs = bad && inARow >= threshold ? nowMs + holdMs : before.heldUntilMs;
  const next = new Map(tracks);
  next.set(key, { inARow: inARow >= threshold ? 0 : inARow, heldUntilMs });
  return next;
}

function held(tracks: Tracks, model: ModelRef, nowMs: number): boolean {
  const until = tracks.get(formatModel(model))?.heldUntilMs ?? null;
  return until !== null && nowMs < until;
}

/**
 * FAILOVER: record one call's outcome. `errorClass` null = the call did not fail at the provider.
 * 413, 429 and auth errors rest the model after ONE error (each with its own rest time): a retry on
 * the same route cannot help (413, auth) or should go to the next key or model (429). Overloaded
 * and other errors rest it after `errors_before_cooldown` in a row (retry first, then move).
 */
export function recordHealth(
  policy: Policy,
  tracks: Tracks,
  model: ModelRef,
  errorClass: ErrorClass | null,
  nowMs: number,
): Tracks {
  const rule = policy.rules.FAILOVER;
  const [threshold, seconds] =
    errorClass === "too_large"
      ? [1, rule.too_large_cooldown_seconds]
      : errorClass === "rate_limited"
        ? [1, rule.rate_limited_cooldown_seconds]
        : errorClass === "auth"
          ? [1, rule.auth_cooldown_seconds]
          : [rule.errors_before_cooldown, rule.cooldown_seconds];
  return update(tracks, model, errorClass !== null, threshold, seconds * 1000, nowMs);
}

export function isCoolingDown(tracks: Tracks, model: ModelRef, nowMs: number): boolean {
  return held(tracks, model, nowMs);
}

/** LATENCY-TARGET: record one completed call's duration. */
export function recordLatency(
  policy: Policy,
  tracks: Tracks,
  model: ModelRef,
  durationMs: number,
  nowMs: number,
): Tracks {
  const rule = policy.rules["LATENCY-TARGET"];
  return update(
    tracks,
    model,
    durationMs > rule.median_call_seconds * 1000,
    rule.misses_in_a_row,
    rule.skip_minutes * 60_000,
    nowMs,
  );
}

export function isSkippedForSlowness(tracks: Tracks, model: ModelRef, nowMs: number): boolean {
  return held(tracks, model, nowMs);
}
