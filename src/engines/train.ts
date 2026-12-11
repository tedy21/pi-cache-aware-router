/**
 * Training for the logistic engine (E-B), from decision records (trace schema >= 4). Pure: the
 * script (scripts/train-logistic.ts) reads files and writes the weights; everything else is here.
 *
 * Example = the first decision of each turn state (one per session per `turnsTotal` value; the
 * many mid-turn decisions share the same signals and would only repeat it).
 * Label   = 1 if any of the next `horizonTurns` turns had a failed command or a failing test.
 *           An example whose future is not fully seen in the trace is dropped, not guessed.
 * Known bias: the label depends on the model that ran those turns (a stronger model fails less),
 * so trained weights learn "trouble given what the router did", not "trouble on the cheap model".
 */
import { engineInput } from "../session";
import type { DecisionRecord } from "../trace/schema";
import type { LogisticWeights } from "./logistic";
import { features, LOGISTIC_FEATURES } from "./logistic";

export interface Example {
  readonly x: readonly number[];
  readonly y: 0 | 1;
}

export function examplesFromRecords(
  records: readonly DecisionRecord[],
  horizonTurns = 2,
): Example[] {
  const bySession = new Map<string, DecisionRecord[]>();
  for (const r of records) {
    if (r.schemaVersion < 4) continue;
    bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
  }
  const examples: Example[] = [];
  for (const session of bySession.values()) {
    session.sort((a, b) => a.seq - b.seq);
    const firstPerTurn = new Map<number, DecisionRecord>();
    for (const r of session) {
      const t = r.engine.inputs.signals.turnsTotal;
      if (!firstPerTurn.has(t)) firstPerTurn.set(t, r);
    }
    const last = session.at(-1);
    if (last === undefined) continue;
    const lastTotal = last.engine.inputs.signals.turnsTotal;
    const lastTurns = last.engine.inputs.signals.turns;
    for (const [t, r] of firstPerTurn) {
      if (t + horizonTurns > lastTotal) continue; // future not seen
      // Turn number k (1-based, absolute) sits at index k - (lastTotal - lastTurns.length) - 1.
      const offset = lastTotal - lastTurns.length;
      const future = lastTurns.slice(t - offset, t - offset + horizonTurns);
      if (future.length < horizonTurns) continue; // fell out of the 20-turn window
      const y = future.some((turn) => !turn.clean) ? 1 : 0;
      examples.push({ x: features(engineInput(r.engine.inputs, r.policy.state)), y });
    }
  }
  return examples;
}

export interface FitOptions {
  readonly epochs: number;
  readonly learningRate: number;
  /** L2 penalty on weights (not the bias): keeps few-example fits from running to infinity. */
  readonly l2: number;
}

export const DEFAULT_FIT: FitOptions = { epochs: 3000, learningRate: 0.5, l2: 0.01 };

/** Full-batch gradient descent from zero. Deterministic: same examples, same weights. */
export function fit(
  examples: readonly Example[],
  options: FitOptions = DEFAULT_FIT,
): { weights: number[]; bias: number; logLoss: number } {
  const n = LOGISTIC_FEATURES.length;
  const w = new Array<number>(n).fill(0);
  let b = 0;
  const m = examples.length;
  if (m === 0) throw new Error("fit: no examples.");
  const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
  const predict = (x: readonly number[]) =>
    sigmoid(x.reduce((z, value, i) => z + (w[i] ?? 0) * value, b));
  for (let epoch = 0; epoch < options.epochs; epoch++) {
    const gw = new Array<number>(n).fill(0);
    let gb = 0;
    for (const { x, y } of examples) {
      const err = predict(x) - y;
      x.forEach((value, i) => (gw[i] = (gw[i] ?? 0) + err * value));
      gb += err;
    }
    for (let i = 0; i < n; i++) {
      w[i] = (w[i] ?? 0) - options.learningRate * ((gw[i] ?? 0) / m + options.l2 * (w[i] ?? 0));
    }
    b -= options.learningRate * (gb / m);
  }
  const eps = 1e-12;
  const logLoss =
    -examples.reduce((sum, { x, y }) => {
      const p = predict(x);
      return sum + (y === 1 ? Math.log(p + eps) : Math.log(1 - p + eps));
    }, 0) / m;
  return { weights: w, bias: b, logLoss };
}

/** Minimum evidence before trained weights may replace the prior. */
export const MIN_EXAMPLES = 40;
export const MIN_PER_CLASS = 5;

export function trainWeights(args: {
  readonly examples: readonly Example[];
  readonly previous: LogisticWeights;
  readonly traceFiles: number;
  readonly horizonTurns: number;
  readonly date: string;
}): LogisticWeights {
  const { examples } = args;
  const positives = examples.filter((e) => e.y === 1).length;
  const negatives = examples.length - positives;
  if (examples.length < MIN_EXAMPLES || positives < MIN_PER_CLASS || negatives < MIN_PER_CLASS) {
    throw new Error(
      `Not enough evidence to train: ${String(examples.length)} examples (${String(positives)} with trouble, ${String(negatives)} without); need >= ${String(MIN_EXAMPLES)} and >= ${String(MIN_PER_CLASS)} of each. The prior stays.`,
    );
  }
  const { weights, bias, logLoss } = fit(examples);
  return {
    version: args.previous.version + 1,
    status: "trained",
    features: [...LOGISTIC_FEATURES],
    weights: weights.map((v) => Math.round(v * 1e4) / 1e4),
    bias: Math.round(bias * 1e4) / 1e4,
    thresholds: args.previous.thresholds,
    trainedOn: {
      date: args.date,
      traceFiles: args.traceFiles,
      examples: examples.length,
      positives,
      horizonTurns: args.horizonTurns,
    },
    note: `Trained by scripts/train-logistic.ts (log loss ${logLoss.toFixed(4)} on its own training set; not a held-out score). Thresholds kept from version ${String(args.previous.version)}.`,
  };
}
