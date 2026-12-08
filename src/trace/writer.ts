import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { TraceRecord } from "./schema";

/** Where trace records go. An interface so tests can collect records in memory. */
export interface TraceSink {
  write(record: TraceRecord): Promise<void>;
}

/**
 * Appends one JSON object per line. Writes are chained, so records keep their order and two
 * concurrent writes never interleave inside one line.
 */
export class JsonlFileSink implements TraceSink {
  private tail: Promise<void> = Promise.resolve();
  private dirReady: Promise<unknown> | undefined;

  constructor(readonly path: string) {}

  write(record: TraceRecord): Promise<void> {
    const line = `${JSON.stringify(record)}\n`;
    const next = this.tail.then(async () => {
      this.dirReady ??= mkdir(dirname(this.path), { recursive: true });
      await this.dirReady;
      await appendFile(this.path, line, "utf8");
    });
    // Keep the chain alive after a failure; the caller still sees this write's error.
    this.tail = next.catch(() => undefined);
    return next;
  }
}
