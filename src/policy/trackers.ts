/**
 * Per-model state behind two rules, kept as immutable maps so the policy stays a pure function:
 * - FAILOVER: errors in a row; after `errors_before_cooldown` the model rests for `cooldown_seconds`.
 * - LATENCY-TARGET: calls in a row slower than `median_call_seconds`; after `misses_in_a_row` the
 *   model is skipped for step-ups for `skip_minutes`.
 * Keys are "provider/model-id". Times are milliseconds since the epoch.
 */
import type { ModelRef } from "../types";
import { formatModel } from "../types";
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

/** FAILOVER: record one call's outcome. `failed` = provider error (429, 5xx, ...). */
export function recordHealth(
  policy: Policy,
  tracks: Tracks,
  model: ModelRef,
  failed: boolean,
  nowMs: number,
): Tracks {
  const rule = policy.rules.FAILOVER;
  return update(
    tracks,
    model,
    failed,
    rule.errors_before_cooldown,
    rule.cooldown_seconds * 1000,
    nowMs,
  );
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
