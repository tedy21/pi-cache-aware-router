/**
 * Shapes of policy/policy.yaml and policy/prices.yaml, as JSON Schema (TypeBox).
 *
 * Every object rejects unknown keys. A misspelt rule or field (say `FLOOR-SENSITVE`) must stop the
 * router at load time: silently ignoring it would drop a floor and nobody would notice.
 *
 * TypeBox is provided by Pi at runtime (Pi docs, extensions.md "Available Imports"), so it is a
 * devDependency here, pinned to the version Pi 1.8.0 ships.
 */
import type { Static, TSchema } from "typebox";
import { Type } from "typebox";

const strict = { additionalProperties: false } as const;

function closed<T extends Record<string, TSchema>>(properties: T) {
  return Type.Object(properties, strict);
}

const Count = Type.Integer({ minimum: 1 });
const Name = Type.String({ minLength: 1 });
/** "provider/model-id"; the id may contain more slashes. Parsed and checked in load.ts. */
const ModelText = Type.String({ minLength: 3 });

export const ThinkingLevelSchema = Type.Union([
  Type.Literal("off"),
  Type.Literal("minimal"),
  Type.Literal("low"),
  Type.Literal("medium"),
  Type.Literal("high"),
  Type.Literal("xhigh"),
  Type.Literal("max"),
]);

export const PolicyFileSchema = closed({
  version: Type.String({ pattern: "^\\d+\\.\\d+\\.\\d+$" }),
  prices_version: Name,
  engine: Type.Union([Type.Literal("rules"), Type.Literal("logistic")]),
  tiers: Type.Array(closed({ name: Name, models: Type.Array(ModelText, { minItems: 1 }) }), {
    minItems: 1,
  }),
  start: closed({ tier: Name, effort: ThinkingLevelSchema }),
  off_model: ModelText,
  rules: closed({
    "FLOOR-SENSITIVE": closed({
      folders: Type.Array(Type.String({ pattern: "^[^/\\\\]+$" }), { minItems: 1 }),
      min_tier: Name,
      min_effort: ThinkingLevelSchema,
    }),
    "STAY-CONTINUATION": closed({
      reasons: Type.Array(Type.Union([Type.Literal("continuation"), Type.Literal("retry")]), {
        minItems: 1,
      }),
    }),
    "STEP-UP-FAILURES": closed({
      failed_commands_in_a_row: Count,
      failing_test_turns: Count,
      within_turns: Count,
    }),
    "STEP-UP-REPEAT": closed({ same_region_edits: Count, within_turns: Count }),
    "STEP-DOWN-CLEAN": closed({
      clean_turns: Count,
      min_confidence: Type.Number({ minimum: 0, maximum: 1 }),
    }),
    "SWITCH-PAYBACK": closed({ pays_back_within_calls: Count }),
    COOLDOWN: closed({ turns: Type.Integer({ minimum: 0 }) }),
    "MAX-SWITCHES": closed({ per_task: Type.Integer({ minimum: 0 }) }),
    "CEILING-TASK": closed({
      reference_cost_usd: Type.Number({ exclusiveMinimum: 0 }),
      max_tier: Name,
    }),
    "LATENCY-TARGET": closed({
      median_call_seconds: Type.Number({ exclusiveMinimum: 0 }),
      misses_in_a_row: Count,
      skip_minutes: Type.Number({ exclusiveMinimum: 0 }),
    }),
    FAILOVER: closed({
      errors_before_cooldown: Count,
      cooldown_seconds: Type.Integer({ minimum: 0 }),
      too_large_cooldown_seconds: Type.Integer({ minimum: 0 }),
      rate_limited_cooldown_seconds: Type.Integer({ minimum: 0 }),
      auth_cooldown_seconds: Type.Integer({ minimum: 0 }),
    }),
  }),
});
export type PolicyFile = Static<typeof PolicyFileSchema>;

const Evidence = Type.Union([
  Type.Literal("doc"),
  Type.Literal("catalog"),
  Type.Literal("run"),
  Type.Literal("assume"),
]);
const UsdPerMillion = Type.Number({ minimum: 0 });

export const PriceRowSchema = closed({
  billing: Type.Union([Type.Literal("free_tier"), Type.Literal("list_price")]),
  input: UsdPerMillion,
  output: UsdPerMillion,
  cache_read: UsdPerMillion,
  cache_write: UsdPerMillion,
  cache_ttl_seconds: Type.Integer({ minimum: 1 }),
  context_window: Type.Integer({ minimum: 1 }),
  checked: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  source: Type.String({ pattern: "^https://" }),
  /** Every number says where it came from (plan.md evidence labels). */
  evidence: closed({
    input: Evidence,
    output: Evidence,
    cache_read: Evidence,
    cache_write: Evidence,
    cache_ttl_seconds: Evidence,
  }),
});
export type PriceRow = Static<typeof PriceRowSchema>;

export const PricesFileSchema = closed({
  version: Name,
  models: Type.Record(ModelText, PriceRowSchema, { minProperties: 1 }),
});
export type PricesFile = Static<typeof PricesFileSchema>;
