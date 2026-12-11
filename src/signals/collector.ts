/**
 * Turns Pi's tool events into the run signals the policy reads (BRIEF R6):
 * - failed commands in a row (bash exits non-zero; Pi reports it as an error result),
 * - failing tests per turn (a test-runner command that failed),
 * - the same region edited again and again (edit/write, located by path and line),
 * - clean turns (no failed command, no failing test): the evidence for STEP-DOWN-CLEAN,
 * - paths tools touched: the ONLY input to FLOOR-SENSITIVE.
 *
 * No Pi imports: index.ts passes the event fields in, so every rule here is unit-tested.
 * Nothing here reads message text; only tool names, tool arguments and error flags.
 */
import type { TurnSummary } from "../policy/decide";

/** Tools whose `path` argument names a FILE. */
const FILE_TOOLS = new Set(["read", "edit", "write"]);
/** Tools whose `path` argument names a FOLDER. */
const FOLDER_TOOLS = new Set(["grep", "find", "ls"]);
const SHELL_TOOLS = new Set(["bash", "powershell"]);

/**
 * Commands that run a test suite. A failure of one of these is a failing-tests signal; any other
 * failed command only counts as a failed command. [assume] covers the runners SWE-rebench repos
 * use most (Python first); a runner not listed still counts as a failed command.
 */
const TEST_COMMAND =
  /(^|[\s;&|(])(pytest|py\.test|tox|nox|unittest|vitest|jest|mocha|rspec|phpunit|ctest|(npm|yarn|pnpm|bun)\s+(run\s+)?test|go\s+test|cargo\s+test|mvn\s+(\S+\s+)*test|gradle\w*\s+test|make\s+(\S+\s+)*test|python\d?(\.\d+)?\s+-m\s+(pytest|unittest))(?=$|[\s;&|)])/;

/** Edits closer than this many lines count as the same region. */
export const REGION_LINES = 20;
/** Turns kept (and written into each decision record); more than any policy window needs. */
export const MAX_TURNS = 20;

export interface SignalSnapshot {
  readonly pathsTouched: readonly string[];
  readonly failedCommandsInARow: number;
  /** Finished turns, oldest first (the last MAX_TURNS only). */
  readonly turns: readonly TurnSummary[];
  /** Turns finished in this session, all of them: places `turns` on an absolute scale (training). */
  readonly turnsTotal: number;
}

export function isTestCommand(command: string): boolean {
  return TEST_COMMAND.test(command);
}

export class SignalCollector {
  private readonly started = new Map<string, { toolName: string; args: unknown }>();
  private readonly paths = new Set<string>();
  private failedInARow = 0;
  private turns: TurnSummary[] = [];
  private turnsTotal = 0;
  private turn = { failedCommand: false, testsFailed: false, regions: new Set<string>() };

  /** tool_execution_start: arguments arrive here, results at toolEnd. */
  toolStart(toolCallId: string, toolName: string, args: unknown): void {
    this.started.set(toolCallId, { toolName, args });
    for (const path of pathsIn(toolName, args)) this.paths.add(path);
  }

  /** tool_execution_end. `details` is the tool result's details object, if any. */
  toolEnd(toolCallId: string, toolName: string, isError: boolean, details: unknown): void {
    const start = this.started.get(toolCallId);
    this.started.delete(toolCallId);
    const args = start?.args;

    if (SHELL_TOOLS.has(toolName)) {
      const command = stringField(args, "command") ?? "";
      if (isError) {
        this.failedInARow += 1;
        this.turn.failedCommand = true;
        if (isTestCommand(command)) this.turn.testsFailed = true;
      } else {
        this.failedInARow = 0;
      }
      return;
    }
    if (isError) return; // a refused edit changed nothing
    const path = stringField(args, "path");
    if (path === undefined) return;
    if (toolName === "edit") {
      const line = numberField(details, "firstChangedLine");
      this.turn.regions.add(
        line === undefined
          ? `${path}:?`
          : `${path}:${String(Math.floor((line - 1) / REGION_LINES) * REGION_LINES + 1)}`,
      );
    } else if (toolName === "write") {
      this.turn.regions.add(`${path}:whole`);
    }
  }

  /** turn_end: close the turn's summary. */
  turnEnd(): void {
    const t = this.turn;
    this.turns.push({
      testsFailed: t.testsFailed,
      editedRegions: [...t.regions].sort(),
      clean: !t.failedCommand && !t.testsFailed,
    });
    this.turnsTotal += 1;
    if (this.turns.length > MAX_TURNS) this.turns = this.turns.slice(-MAX_TURNS);
    this.turn = { failedCommand: false, testsFailed: false, regions: new Set() };
  }

  snapshot(): SignalSnapshot {
    return {
      pathsTouched: [...this.paths].sort(),
      failedCommandsInARow: this.failedInARow,
      turns: [...this.turns],
      turnsTotal: this.turnsTotal,
    };
  }
}

/**
 * Paths a tool call touches, for FLOOR-SENSITIVE. Folders get a trailing "/" so their own name
 * counts as a folder. Shell commands are split into words and every word is treated as a possible
 * folder: `cd payments && make` raises the floor. That over-matches (`echo auth` raises it too),
 * which errs on the safe side: a floor raised by mistake costs money, a floor missed costs safety.
 */
export function pathsIn(toolName: string, args: unknown): string[] {
  if (SHELL_TOOLS.has(toolName)) {
    const command = stringField(args, "command") ?? "";
    return command
      .split(/[\s;&|()<>"'`=]+/)
      .filter((word) => /^[\w.\-/\\]+$/.test(word) && !word.startsWith("-"))
      .map((word) => `${word.replace(/[\\/]+$/, "")}/`);
  }
  const path = stringField(args, "path");
  if (path === undefined || path === "") return [];
  if (FILE_TOOLS.has(toolName)) return [path];
  if (FOLDER_TOOLS.has(toolName)) return [`${path.replace(/[\\/]+$/, "")}/`];
  return [path];
}

function stringField(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" ? field : undefined;
}

function numberField(value: unknown, key: string): number | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "number" && Number.isFinite(field) ? field : undefined;
}
