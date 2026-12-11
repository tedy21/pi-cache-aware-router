/**
 * Run one sub-task as a child `pi` process (pattern from Pi 1.8.0's examples/extensions/subagent):
 *   pi --mode json -p --no-session -ne --model <provider/id> --thinking <level> --tools <list> <prompt>
 * `-ne` loads no extensions, so the child never loads this router (no recursion) and runs exactly
 * the model the policy chose. `--no-session` keeps no session file; the parent records the usage
 * with pi.appendUsage and the router writes a `subtask` trace record.
 */
import { spawn } from "node:child_process";

export interface ChildCall {
  readonly provider: string;
  readonly model: string;
  readonly stopReason: string;
  readonly errorMessage: string | null;
  readonly usage: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly totalTokens: number;
    readonly cost: {
      readonly input: number;
      readonly output: number;
      readonly cacheRead: number;
      readonly cacheWrite: number;
      readonly total: number;
    };
  };
}

export interface ChildResult {
  readonly calls: readonly ChildCall[];
  /** Text of the last assistant message: the deliverable. */
  readonly finalText: string;
  readonly exitCode: number | null;
  readonly aborted: boolean;
  readonly spawnError: string | null;
  /** Last 2000 characters of stderr, for the error record. */
  readonly stderrTail: string;
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** One line of `pi --mode json` output → an assistant call, or null for every other event. */
export function parseChildLine(line: string): { call: ChildCall; text: string } | null {
  if (line.trim() === "") return null;
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return null; // Pi mixes plain-text diagnostics into the stream.
  }
  const e = event as { type?: unknown; message?: Record<string, unknown> };
  if (e.type !== "message_end" || e.message?.["role"] !== "assistant") return null;
  const m = e.message;
  const u = (m["usage"] ?? {}) as Record<string, unknown>;
  const c = (u["cost"] ?? {}) as Record<string, unknown>;
  const content = Array.isArray(m["content"]) ? (m["content"] as unknown[]) : [];
  const text = content
    .map((part) => {
      const p = part as { type?: unknown; text?: unknown };
      return p.type === "text" && typeof p.text === "string" ? p.text : "";
    })
    .join("");
  return {
    text,
    call: {
      provider: String(m["provider"]),
      model: String(m["model"]),
      stopReason: String(m["stopReason"]),
      errorMessage: typeof m["errorMessage"] === "string" ? m["errorMessage"] : null,
      usage: {
        input: n(u["input"]),
        output: n(u["output"]),
        cacheRead: n(u["cacheRead"]),
        cacheWrite: n(u["cacheWrite"]),
        totalTokens: n(u["totalTokens"]),
        cost: {
          input: n(c["input"]),
          output: n(c["output"]),
          cacheRead: n(c["cacheRead"]),
          cacheWrite: n(c["cacheWrite"]),
          total: n(c["total"]),
        },
      },
    },
  };
}

export interface ChildOptions {
  /** The executable and its leading arguments, e.g. [process.execPath, <pi cli script>]. */
  readonly command: readonly [string, ...string[]];
  readonly model: string;
  readonly thinkingLevel: string;
  readonly tools: readonly string[];
  readonly prompt: string;
  readonly cwd: string;
  readonly signal?: AbortSignal | undefined;
}

export function childArgs(options: ChildOptions): string[] {
  return [
    ...options.command.slice(1),
    "--mode",
    "json",
    "-p",
    "--no-session",
    "-ne",
    "--model",
    options.model,
    "--thinking",
    options.thinkingLevel,
    "--tools",
    options.tools.join(","),
    options.prompt,
  ];
}

export function runChild(options: ChildOptions): Promise<ChildResult> {
  return new Promise((resolve) => {
    const calls: ChildCall[] = [];
    let finalText = "";
    let buffer = "";
    let stderr = "";
    let aborted = false;
    let settled = false;
    const finish = (exitCode: number | null, spawnError: string | null) => {
      if (settled) return;
      settled = true;
      resolve({ calls, finalText, exitCode, aborted, spawnError, stderrTail: stderr.slice(-2000) });
    };
    const take = (line: string) => {
      const parsed = parseChildLine(line);
      if (parsed === null) return;
      calls.push(parsed.call);
      if (parsed.text !== "") finalText = parsed.text;
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(options.command[0], childArgs(options), {
        cwd: options.cwd,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error: unknown) {
      finish(null, error instanceof Error ? error.message : String(error));
      return;
    }
    const abort = () => {
      aborted = true;
      child.kill("SIGTERM");
    };
    if (options.signal?.aborted === true) abort();
    options.signal?.addEventListener("abort", abort, { once: true });

    child.stdout?.on("data", (data: Buffer) => {
      const lines = data.toString().split("\n");
      lines[0] = buffer + (lines[0] ?? "");
      buffer = lines.pop() ?? "";
      for (const line of lines) take(line);
    });
    child.stderr?.on("data", (data: Buffer) => {
      stderr += data.toString();
    });
    child.on("error", (error) => {
      finish(null, error.message);
    });
    child.on("close", (code) => {
      take(buffer);
      options.signal?.removeEventListener("abort", abort);
      finish(code, null);
    });
  });
}
