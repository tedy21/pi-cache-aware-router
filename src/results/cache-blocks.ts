/**
 * How NVIDIA's API reports cached tokens, measured from Pi session files (finding F22).
 *
 * Observation: `cacheRead` grows in whole blocks. The rule checked here: on a follow-up call it
 * equals floor((previous input + previous output) / block) × block. The estimator instead treats
 * the whole previous input as warm, so it under-prices the part after the last full block.
 * Analysis only: the router does not use this rule (it was found after the policy was frozen).
 */
import type { PiCall } from "./compute";

export const NVIDIA_BLOCK = 2112;

export interface BlockCheck {
  /** Calls to the provider that reported usage. */
  readonly calls: number;
  /** Of those, calls whose cacheRead is a whole number of blocks. */
  readonly wholeBlocks: number;
  /** Calls with an earlier call to compare with. */
  readonly followUps: number;
  /** Of those, calls where the rule gives the reported cacheRead exactly. */
  readonly exact: number;
}

export function checkBlocks(calls: readonly PiCall[], provider: string, block: number): BlockCheck {
  let total = 0;
  let wholeBlocks = 0;
  let followUps = 0;
  let exact = 0;
  let previous: number | null = null;
  for (const call of calls) {
    const input = call.uncachedInput + call.cacheRead + call.cacheWrite;
    if (call.source !== "message" || call.provider !== provider || input === 0) {
      previous = null;
      continue;
    }
    total += 1;
    if (call.cacheRead % block === 0) wholeBlocks += 1;
    if (previous !== null) {
      followUps += 1;
      if (Math.floor(previous / block) * block === call.cacheRead) exact += 1;
    }
    previous = input + call.output;
  }
  return { calls: total, wholeBlocks, followUps, exact };
}
