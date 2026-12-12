import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = await readFile(fileURLToPath(new URL("../src/index.ts", import.meta.url)), "utf8");

describe("parent tool-set integrity", () => {
  it("never changes active tools through the extension API", () => {
    expect(source).not.toMatch(/\.setActiveTools\s*\(/);
    expect(source).not.toMatch(/\.getActiveTools\s*\(/);
  });

  it("registers routed_subtask only from an explicit process-start opt-in", () => {
    expect(source).toMatch(
      /process\.env\["COPPERLINE_SUBTASKS"\]\s*===\s*"1"\s*\)\s*pi\.registerTool\(/,
    );
    const sessionStart = source.slice(source.indexOf('pi.on("session_start"'));
    expect(sessionStart).not.toContain("registerTool");
    expect(sessionStart).not.toContain("setActiveTools");
  });
});
