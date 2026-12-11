import { isAbsolute, join, resolve } from "node:path";
import type { ModelRef } from "./types";

/**
 * Where the router finds its files. Every routing setting lives in the policy files
 * (src/policy/load.ts); the environment only says where they are.
 */
export interface RouterConfig {
  /** Folder holding policy.yaml and prices.yaml. */
  readonly policyDir: string;
  readonly traceDir: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/**
 * Parse "provider/model-id". The id may itself contain "/" (OpenRouter ids such as
 * "openrouter/anthropic/claude-x"), so only the first "/" separates provider from id.
 */
export function parseModelRef(text: string): ModelRef {
  const trimmed = text.trim();
  const slash = trimmed.indexOf("/");
  const provider = slash === -1 ? "" : trimmed.slice(0, slash);
  const id = slash === -1 ? "" : trimmed.slice(slash + 1);
  if (provider === "" || id === "") {
    throw new ConfigError(`Expected "<provider>/<model-id>", got "${text}".`);
  }
  return { provider, id };
}

/**
 * @param defaultPolicyDir the policy/ folder shipped next to the extension's source.
 */
export function loadConfig(
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
  defaultPolicyDir: string,
): RouterConfig {
  const rawPolicyDir = env["ROUTER_POLICY_DIR"];
  const rawTraceDir = env["ROUTER_TRACE_DIR"];
  return {
    policyDir:
      rawPolicyDir === undefined || rawPolicyDir.trim() === ""
        ? defaultPolicyDir
        : isAbsolute(rawPolicyDir)
          ? rawPolicyDir
          : resolve(cwd, rawPolicyDir),
    traceDir:
      rawTraceDir === undefined || rawTraceDir.trim() === ""
        ? join(cwd, ".router", "traces")
        : rawTraceDir,
  };
}
