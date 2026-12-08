import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig, parseModelRef } from "../src/config";

describe("parseModelRef", () => {
  it("splits provider and id at the first slash only", () => {
    expect(parseModelRef("anthropic/claude-opus-5-5")).toEqual({
      provider: "anthropic",
      id: "claude-opus-5-5",
    });
    expect(parseModelRef(" openrouter/anthropic/claude-x ")).toEqual({
      provider: "openrouter",
      id: "anthropic/claude-x",
    });
  });

  it.each(["", "opus", "/claude", "anthropic/", "  "])("rejects %j", (text) => {
    expect(() => parseModelRef(text)).toThrow(ConfigError);
  });
});

describe("loadConfig", () => {
  it("defaults: no default model, traces under <cwd>/.router/traces", () => {
    expect(loadConfig({}, "/work")).toEqual({
      defaultModel: null,
      traceDir: join("/work", ".router", "traces"),
    });
  });

  it("reads both environment variables", () => {
    const config = loadConfig(
      { ROUTER_DEFAULT_MODEL: "openai/gpt-6-luna", ROUTER_TRACE_DIR: "/traces" },
      "/work",
    );
    expect(config.defaultModel).toEqual({ provider: "openai", id: "gpt-6-luna" });
    expect(config.traceDir).toBe("/traces");
  });

  it("fails at load time on a malformed default model", () => {
    expect(() => loadConfig({ ROUTER_DEFAULT_MODEL: "gpt-6-luna" }, "/work")).toThrow(ConfigError);
  });
});
