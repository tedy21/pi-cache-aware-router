/**
 * Pi extension entry point: wiring only. All decisions live in the Pi-free core (session.ts and
 * the modules it uses), so they can be unit-tested without Pi.
 *
 * Registers the virtual model `copperline/auto`. Pi calls its route() before EVERY model request
 * (docs/virtual-models.md); the router answers with a physical model and thinking level.
 *
 * The plugin never edits Pi's context or provider request (no `context` or
 * `before_provider_request` handlers): Pi's context management stays untouched (BRIEF R5).
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { estimateTokens, VERSION as PI_VERSION } from "@earendil-works/pi-coding-agent";
import { loadConfig } from "./config";
import { latestUserText, taskHints } from "./engines/hints";
import { createEngine } from "./engines/index";
import { loadPolicy } from "./policy/load";
import { renderReceipt, writeReceipt } from "./receipt";
import type { AssistantResult, RouteRequestInput } from "./session";
import { RouterSession } from "./session";
import { JsonlFileSink } from "./trace/writer";
import {
  describeModeChange,
  explainDecisions,
  parseRouteArgs,
  ROUTE_USAGE,
} from "./ui/route-command";
import { formatModel } from "./types";
import { runChild } from "./subtask/run";
import { ROUTER_VERSION } from "./version";
import { Type } from "typebox";

export const VIRTUAL_PROVIDER = "copperline";
export const VIRTUAL_ID = "auto";
export const SUBTASK_TOOL = "routed_subtask";

const SubtaskParams = Type.Object({
  goal: Type.String({ description: "What the sub-task must achieve, in one or two sentences." }),
  context: Type.String({
    description:
      "Everything the sub-task needs to know. It starts with a fresh context and cannot see this conversation.",
  }),
  files: Type.Array(Type.String(), { description: "Paths the sub-task should read or change." }),
  deliverable: Type.String({ description: "What the sub-task must return." }),
  readOnly: Type.Optional(
    Type.Boolean({
      description: "Default true: read-only tools. False lets it run bash and edit files.",
    }),
  ),
});

/** policy/ sits next to src/ in the repo and in the container (/opt/router/policy). */
const SHIPPED_POLICY_DIR = fileURLToPath(new URL("../policy", import.meta.url));

export default function copperlineRouter(pi: ExtensionAPI): void {
  const config = loadConfig(process.env, process.cwd(), SHIPPED_POLICY_DIR);
  // Throws PolicyError listing every problem: Pi then reports the extension as failed to load.
  // Routing on a half-read policy would be worse than no router.
  const policy = loadPolicy(config.policyDir);
  // Throws for an engine that does not exist yet (e.g. `engine: logistic` before T23): same rule.
  const engine = createEngine(policy);
  let session: RouterSession | null = null;

  /** One RouterSession per Pi session; a new session id flushes the old one first. */
  async function sessionFor(ctx: ExtensionContext): Promise<RouterSession> {
    const sessionId = ctx.sessionManager.getSessionId();
    if (session?.sessionId === sessionId) return session;
    if (session !== null) await finish(session, ctx);
    session = new RouterSession(sessionId, {
      sink: new JsonlFileSink(join(config.traceDir, `${sessionId}.jsonl`)),
      now: () => Date.now(),
      policy,
      engine,
    });
    return session;
  }

  /** Trace failures must be visible, never swallowed: evidence for every number depends on them. */
  function reportTraceFailure(ctx: ExtensionContext, error: unknown): void {
    const text = `copperline router: trace write failed: ${error instanceof Error ? error.message : String(error)}`;
    if (ctx.hasUI) ctx.ui.notify(text, "error");
    else process.stderr.write(`${text}\n`);
  }

  /** Text for the engineer: the UI when there is one, stderr otherwise (stdout is Pi's output). */
  function tell(ctx: ExtensionContext, text: string, level: "info" | "warning" | "error" = "info") {
    if (ctx.hasUI) ctx.ui.notify(text, level);
    else process.stderr.write(`${text}\n`);
  }

  /** End of a task: write any pending decision, then its receipt (BRIEF R7). */
  async function finish(current: RouterSession, ctx: ExtensionContext): Promise<string | null> {
    try {
      await current.close();
      if (current.records.length === 0) return null;
      return await writeReceipt(config.traceDir, current.receipt());
    } catch (error: unknown) {
      reportTraceFailure(ctx, error);
      return null;
    }
  }

  pi.registerCommand("route", {
    description: "Explain routing; /route off | on | pin <provider/model> | receipt",
    getArgumentCompletions: (prefix) => {
      const items = ["off", "on", "pin", "receipt", "help"]
        .filter((verb) => verb.startsWith(prefix.trim()))
        .map((verb) => ({ value: verb, label: verb }));
      return items.length > 0 ? items : null;
    },
    handler: async (args, ctx) => {
      const current = await sessionFor(ctx);
      const command = parseRouteArgs(args, policy);
      switch (command.kind) {
        case "status":
          tell(ctx, explainDecisions(current.records, current.mode, policy));
          return;
        case "set":
          current.mode = command.mode;
          tell(ctx, describeModeChange(command.mode, policy));
          return;
        case "receipt": {
          await current.close();
          const path = await writeReceipt(config.traceDir, current.receipt()).catch(
            (error: unknown) => {
              reportTraceFailure(ctx, error);
              return null;
            },
          );
          tell(
            ctx,
            `${renderReceipt(current.receipt())}${path === null ? "" : `\nWritten to ${path}`}`,
          );
          return;
        }
        case "help":
          tell(ctx, ROUTE_USAGE);
          return;
        case "error":
          tell(ctx, command.message, "warning");
          return;
      }
    },
  });

  // Register at extension load only when explicitly enabled for a routed session. This keeps
  // pinned A/B runs' declared tools identical to stock Pi and avoids mutating the parent's
  // active tool set in a lifecycle hook.
  if (process.env["COPPERLINE_SUBTASKS"] === "1")
    pi.registerTool({
      name: SUBTASK_TOOL,
      label: "Routed sub-task",
      description:
        "Run a self-contained part of the work in a FRESH context, on a model the router picks for it (cheaper for simple look-ups, stronger for hard parts). Write a complete spec: the sub-task sees only goal, context, files and deliverable, never this conversation. Returns the deliverable.",
      promptSnippet: `${SUBTASK_TOOL}: delegate a self-contained part of the work, with a written spec, to a fresh context on a routed model`,
      parameters: SubtaskParams,
      async execute(_toolCallId, params, signal, _onUpdate, ctx) {
        const current = await sessionFor(ctx);
        const spec = {
          goal: params.goal,
          context: params.context,
          files: params.files,
          deliverable: params.deliverable,
          readOnly: params.readOnly ?? true,
        };
        // Pi's CLI script: the child is the same pinned Pi, run with -ne (no extensions, no router).
        const script = process.argv[1];
        const { record, result } = await current.runSubtask(
          spec,
          ctx.thinkingLevel ?? policy.start.effort,
          (request) =>
            runChild({
              command: script === undefined ? ["pi"] : [process.execPath, script],
              model: formatModel(request.model),
              thinkingLevel: request.thinkingLevel,
              tools: request.tools,
              prompt: request.prompt,
              cwd: ctx.cwd,
              signal,
            }),
        );
        // Pi's session totals (footer, /session, the session file) include the child's usage.
        for (const call of result?.calls ?? []) {
          pi.appendUsage({
            kind: "subagent",
            provider: call.provider,
            model: call.model,
            usage: call.usage,
            note: `${SUBTASK_TOOL} #${String(record.subtaskSeq)} (${record.policy.rule ?? "route_failed"})`,
          });
        }
        const head = `[${SUBTASK_TOOL} #${String(record.subtaskSeq)}: ${record.chosen === null ? "no model" : formatModel(record.chosen)} by ${record.policy.rule ?? "route_failed"}, ${record.outcome}]`;
        const body =
          record.outcome === "completed"
            ? (result?.finalText ?? "")
            : `Error: ${record.error ?? "unknown"}`;
        return { content: [{ type: "text", text: `${head}\n${body}` }], details: undefined };
      },
    });

  pi.on("session_start", async (_event, ctx) => {
    const current = await sessionFor(ctx);
    await current
      .pluginLoaded({ routerVersion: ROUTER_VERSION, piVersion: PI_VERSION })
      .catch((error: unknown) => {
        reportTraceFailure(ctx, error);
      });
  });

  pi.registerVirtualModel({
    provider: VIRTUAL_PROVIDER,
    id: VIRTUAL_ID,
    name: "Copperline Auto (router)",
    thinkingLevels: ["off", "low", "medium", "high"],
    async route(request, ctx) {
      const current = await sessionFor(ctx);
      // F8: Pi gives no context size on the first call. Fall back to Pi's own chars/4 estimate
      // over the request, so the first estimate follows the prefix size instead of counting 0.
      const usageTokens = ctx.getContextUsage()?.tokens ?? null;
      const estimated = request.messages.reduce((sum, message) => sum + estimateTokens(message), 0);
      const input: RouteRequestInput = {
        reason: request.reason,
        requestedThinkingLevel: request.thinkingLevel,
        previous:
          request.previous === undefined
            ? null
            : {
                model: { provider: request.previous.model.provider, id: request.previous.model.id },
                thinkingLevel: request.previous.thinkingLevel ?? null,
              },
        contextTokens: usageTokens ?? (estimated > 0 ? estimated : null),
        contextTokensSource:
          usageTokens !== null
            ? "pi_context_usage"
            : estimated > 0
              ? "pi_estimate_tokens"
              : "unknown",
        messageCount: request.messages.length,
        // Task text becomes hint ids here and goes no further (src/engines/hints.ts).
        taskHints: taskHints(latestUserText(request.messages)),
      };

      // Throws (after recording route_failed) when no decision is possible. Pi then ends the
      // request with an error: a loud failure, never a silent fallback to some other model.
      const decision = await current.decide(input);
      const model = ctx.modelRegistry.find(decision.model.provider, decision.model.id);
      if (model === undefined) {
        const error = new Error(
          `copperline/auto chose ${formatModel(decision.model)}, which is not in Pi's model catalog.`,
        );
        await current.routeFailed(error);
        throw error;
      }
      return { model, thinkingLevel: decision.thinkingLevel };
    },
  });

  pi.on("message_end", async (event, ctx) => {
    const message = event.message;
    if (message.role !== "assistant" || session === null) return;
    const result: AssistantResult = {
      provider: message.provider,
      model: message.model,
      thinkingLevel: message.thinkingLevel,
      stopReason: message.stopReason,
      errorMessage: message.errorMessage,
      usage: message.usage,
    };
    await session.complete(result).catch((error: unknown) => {
      reportTraceFailure(ctx, error);
    });
  });

  // Run signals (BRIEF R6) and paths touched (FLOOR-SENSITIVE): tool names, arguments and error
  // flags only. Read-only: these handlers never change a tool call or its result.
  pi.on("tool_execution_start", async (event, ctx) => {
    (await sessionFor(ctx)).signals.toolStart(event.toolCallId, event.toolName, event.args);
  });
  pi.on("tool_execution_end", async (event, ctx) => {
    const details: unknown = (event.result as { details?: unknown } | undefined)?.details;
    (await sessionFor(ctx)).signals.toolEnd(
      event.toolCallId,
      event.toolName,
      event.isError,
      details,
    );
  });
  pi.on("turn_end", async (_event, ctx) => {
    (await sessionFor(ctx)).turnEnd();
  });

  // A compaction rewrites the prompt prefix: the next call's cache is cold (BRIEF R5, SOURCES M17).
  pi.on("session_compact", async (_event, ctx) => {
    (await sessionFor(ctx)).noteCompaction();
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    if (session !== null) await finish(session, ctx);
    session = null;
  });
}
