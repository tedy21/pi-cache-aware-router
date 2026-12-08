import { join } from "node:path";
import type { ModelRef } from "./types";

/**
 * Skeleton configuration from environment variables. T16 replaces this with the validated
 * policy file; the environment then only points at that file.
 */
export interface RouterConfig {
  /** Model for the first request of a session. Null means "not configured": routing then fails loudly. */
  readonly defaultModel: ModelRef | null;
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

export function loadConfig(
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
): RouterConfig {
  const rawDefault = env["ROUTER_DEFAULT_MODEL"];
  const rawTraceDir = env["ROUTER_TRACE_DIR"];
  return {
    defaultModel:
      rawDefault === undefined || rawDefault.trim() === "" ? null : parseModelRef(rawDefault),
    traceDir:
      rawTraceDir === undefined || rawTraceDir.trim() === ""
        ? join(cwd, ".router", "traces")
        : rawTraceDir,
  };
}
