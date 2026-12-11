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
  it("defaults: the shipped policy folder, traces under <cwd>/.router/traces", () => {
    expect(loadConfig({}, "/work", "/opt/router/policy")).toEqual({
      policyDir: "/opt/router/policy",
      traceDir: join("/work", ".router", "traces"),
    });
  });

  it("reads both environment variables; a relative policy folder is relative to cwd", () => {
    const config = loadConfig(
      { ROUTER_POLICY_DIR: "tuned", ROUTER_TRACE_DIR: "/traces" },
      "/work",
      "/opt/router/policy",
    );
    expect(config.policyDir).toBe(join("/work", "tuned"));
    expect(config.traceDir).toBe("/traces");
    expect(loadConfig({ ROUTER_POLICY_DIR: "/p" }, "/work", "/x").policyDir).toBe("/p");
  });
});
