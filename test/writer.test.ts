import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PluginLoadedRecord } from "../src/trace/schema";
import { JsonlFileSink } from "../src/trace/writer";

function loaded(n: number): PluginLoadedRecord {
  return {
    type: "plugin_loaded",
    schemaVersion: 2,
    ts: `t${String(n)}`,
    sessionId: "s",
    routerVersion: "0.0.1",
    piVersion: "1.8.0",
    engine: "skeleton-stay",
    defaultModel: null,
    policy: { version: "1.0.0", pricesVersion: "2026-12-09", sha256: "0".repeat(64) },
  };
}

describe("JsonlFileSink", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "router-trace-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("creates missing directories and writes one JSON object per line, in call order", async () => {
    const path = join(dir, "nested", "deeper", "s.jsonl");
    const sink = new JsonlFileSink(path);
    await Promise.all(Array.from({ length: 50 }, (_, i) => sink.write(loaded(i))));
    const lines = (await readFile(path, "utf8")).trimEnd().split("\n");
    expect(lines).toHaveLength(50);
    expect(lines.map((l) => (JSON.parse(l) as PluginLoadedRecord).ts)).toEqual(
      Array.from({ length: 50 }, (_, i) => `t${String(i)}`),
    );
  });

  it("reports a failed write to the caller and keeps working afterwards", async () => {
    const blocker = join(dir, "file");
    await new JsonlFileSink(blocker).write(loaded(0)); // a file where a directory is needed
    const bad = new JsonlFileSink(join(blocker, "s.jsonl"));
    await expect(bad.write(loaded(1))).rejects.toThrow();
    await expect(bad.write(loaded(2))).rejects.toThrow(); // chain still alive, still honest
  });
});
