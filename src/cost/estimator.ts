/**
 * Prices the next call two ways before any switch (BRIEF R3): stay on the current model, or switch
 * to another one. Pure: no Pi, no clock, no I/O, so every number can be checked by hand.
 *
 * Billing model (SOURCES M9: each input token is billed at exactly one rate):
 *   cost = cacheRead x cache_read + coldInput x cache_write + output x output      (USD per 1M tokens)
 * where coldInput is every input token that is not read from the cache. `cache_write` is the price of
 * such a token (prices.yaml, never below `input`), so a provider with no write premium is priced right.
 *
 * Simplifications (stated in DESIGN.md):
 * - The prefix is what the previous call sent; it is either fully warm or fully cold. Partial hits
 *   (OpenAI is best-effort, M4a/M35) show up as estimate-vs-actual drift in the traces.
 * - Minimum cacheable sizes (M18) are ignored: a prefix that small costs too little to matter.
 * - Later calls are assumed to look like this one (same prefix, new input and output), for pay-back.
 */
import type { ModelRef } from "../types";
import { sameModel } from "../types";

/** The price fields the estimator needs, per million tokens (a prices.yaml row). */
export interface CallPrice {
  readonly model: ModelRef;
  readonly input: number;
  readonly output: number;
  readonly cache_read: number;
  readonly cache_write: number;
  readonly cache_ttl_seconds: number;
}

/** What the router knows about the session just before the call. */
export interface CallShape {
  /** Input tokens the previous call sent: the part a warm cache can serve. 0 on the first call. */
  readonly prefixTokens: number;
  /** Input tokens added since the previous call (its answer, tool results, the new message). */
  readonly newInputTokens: number;
  /** Expected output tokens (reasoning included, M21). */
  readonly expectedOutputTokens: number;
}

/** Why the current model's cache counts as cold. */
export type ColdReason =
  "first_call" | "idle_past_ttl" | "compacted" | "model_changed" | "effort_changed";

/** What is known about the current model's cache. */
export interface CacheState {
  /** The model that served the previous call; null on the first call. */
  readonly model: ModelRef | null;
  /** Seconds since the previous call STARTED (lifetimes count from the request start, M3). */
  readonly secondsSinceLastRequestStart: number | null;
  /** A compaction happened since the previous call: the prefix changed (M17). */
  readonly compactedSinceLastCall: boolean;
  /**
   * The effort level changes on this call. Both providers say this can break the cache (M12-M14);
   * priced as cold until experiment E4 shows otherwise (decision 12-08).
   */
  readonly effortChanged: boolean;
}

export interface CallEstimate {
  readonly model: ModelRef;
  readonly cache: "warm" | "cold";
  readonly coldReason: ColdReason | null;
  readonly tokens: {
    readonly cacheRead: number;
    readonly coldInput: number;
    readonly output: number;
  };
  readonly usd: {
    readonly cacheRead: number;
    readonly coldInput: number;
    readonly output: number;
    readonly total: number;
  };
}

export interface SwitchEstimate {
  readonly stay: CallEstimate;
  readonly switchTo: CallEstimate;
  /** switch - stay on the next call. Positive = switching makes the next call dearer. */
  readonly extraNowUsd: number;
  /** Warm stay - warm target on every later call. Positive = the target is cheaper per call. */
  readonly savingPerLaterCallUsd: number;
  /**
   * Calls after this one until the switch has paid for itself: 0 = cheaper already on this call;
   * null = never (the target is not cheaper per call). The policy compares it with
   * SWITCH-PAYBACK / STEP-DOWN-CLEAN.
   */
  readonly paysBackWithinCalls: number | null;
}

const PER_MILLION = 1_000_000;

/** Is the current model's cache still warm for the next call? Null reason = warm. */
export function coldReasonFor(state: CacheState, current: CallPrice): ColdReason | null {
  if (state.model === null || state.secondsSinceLastRequestStart === null) return "first_call";
  if (!sameModel(state.model, current.model)) return "model_changed";
  if (state.compactedSinceLastCall) return "compacted";
  if (state.effortChanged) return "effort_changed";
  if (state.secondsSinceLastRequestStart >= current.cache_ttl_seconds) return "idle_past_ttl";
  return null;
}

/** Cost of one call on `price`, with the prefix warm or cold. */
export function priceCall(
  price: CallPrice,
  shape: CallShape,
  coldReason: ColdReason | null,
): CallEstimate {
  checkShape(shape);
  const warm = coldReason === null;
  const cacheRead = warm ? shape.prefixTokens : 0;
  const coldInput = (warm ? 0 : shape.prefixTokens) + shape.newInputTokens;
  const output = shape.expectedOutputTokens;
  const usd = {
    cacheRead: (cacheRead * price.cache_read) / PER_MILLION,
    coldInput: (coldInput * price.cache_write) / PER_MILLION,
    output: (output * price.output) / PER_MILLION,
  };
  return {
    model: price.model,
    cache: warm ? "warm" : "cold",
    coldReason,
    tokens: { cacheRead, coldInput, output },
    usd: { ...usd, total: usd.cacheRead + usd.coldInput + usd.output },
  };
}

/** Stay on `current` vs switch to `target` for the next call, and how fast the switch pays back. */
export function estimateSwitch(
  current: CallPrice,
  target: CallPrice,
  shape: CallShape,
  state: CacheState,
): SwitchEstimate {
  const stay = priceCall(current, shape, coldReasonFor(state, current));
  // Another model can never read this cache (M11), so a switch is always a cold call.
  const switchTo = priceCall(
    target,
    shape,
    sameModel(current.model, target.model) ? coldReasonFor(state, target) : "model_changed",
  );
  const extraNowUsd = switchTo.usd.total - stay.usd.total;

  // After the first call both sides are warm: the steady per-call cost decides the pay-back.
  const later: CallShape = {
    prefixTokens: shape.prefixTokens + shape.newInputTokens,
    newInputTokens: shape.newInputTokens,
    expectedOutputTokens: shape.expectedOutputTokens,
  };
  const savingPerLaterCallUsd =
    priceCall(current, later, null).usd.total - priceCall(target, later, null).usd.total;

  let paysBackWithinCalls: number | null;
  if (extraNowUsd <= 0) paysBackWithinCalls = 0;
  else if (savingPerLaterCallUsd <= 0) paysBackWithinCalls = null;
  else paysBackWithinCalls = Math.ceil(extraNowUsd / savingPerLaterCallUsd - 1e-9);

  return { stay, switchTo, extraNowUsd, savingPerLaterCallUsd, paysBackWithinCalls };
}

function checkShape(shape: CallShape): void {
  for (const [name, value] of Object.entries(shape)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`CallShape.${name} must be a finite number >= 0, got ${String(value)}`);
    }
  }
}

/** The token counts of a finished call, as the provider reported them. */
export interface CallUsage {
  readonly uncachedInput: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly output: number;
}

/**
 * What a finished call would cost at the reference (list) prices in prices.yaml. Our calls are
 * free-tier, so this is the number CEILING-TASK compares, not money spent. Cache writes are priced
 * at `cache_write`, uncached input at `input` (SOURCES M9: one rate per token).
 */
export function referenceCostUsd(price: CallPrice, usage: CallUsage): number {
  return (
    (usage.uncachedInput * price.input +
      usage.cacheRead * price.cache_read +
      usage.cacheWrite * price.cache_write +
      usage.output * price.output) /
    PER_MILLION
  );
}
