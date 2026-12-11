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
import { VERSION as PI_VERSION } from "@earendil-works/pi-coding-agent";
import { loadConfig } from "./config";
import { loadPolicy, priceOf, tierOf } from "./policy/load";
import type { AssistantResult } from "./session";
import { RouterSession } from "./session";
import { SKELETON_ENGINE_NAME } from "./skeleton";
import { JsonlFileSink } from "./trace/writer";
import type { RouteInput } from "./types";
import { formatModel } from "./types";
import { ROUTER_VERSION } from "./version";

export const VIRTUAL_PROVIDER = "copperline";
export const VIRTUAL_ID = "auto";

/** policy/ sits next to src/ in the repo and in the container (/opt/router/policy). */
const SHIPPED_POLICY_DIR = fileURLToPath(new URL("../policy", import.meta.url));

export default function copperlineRouter(pi: ExtensionAPI): void {
  const config = loadConfig(process.env, process.cwd(), SHIPPED_POLICY_DIR);
  // Throws PolicyError listing every problem: Pi then reports the extension as failed to load.
  // Routing on a half-read policy would be worse than no router.
  const policy = loadPolicy(config.policyDir);
  const defaultModel = policy.start.tier.models[0] ?? null;
  let session: RouterSession | null = null;

  /** One RouterSession per Pi session; a new session id flushes the old one first. */
  async function sessionFor(ctx: ExtensionContext): Promise<RouterSession> {
    const sessionId = ctx.sessionManager.getSessionId();
    if (session?.sessionId === sessionId) return session;
    await session?.close();
    session = new RouterSession(sessionId, {
      sink: new JsonlFileSink(join(config.traceDir, `${sessionId}.jsonl`)),
      now: () => Date.now(),
      defaultModel,
      prices: {
        allowed: policy.tiers.flatMap((tier) => tier.models),
        lookup: (model) =>
          tierOf(policy, model) === undefined ? undefined : priceOf(policy, model),
      },
    });
    return session;
  }

  /** Trace failures must be visible, never swallowed: evidence for every number depends on them. */
  function reportTraceFailure(ctx: ExtensionContext, error: unknown): void {
    const text = `copperline router: trace write failed: ${error instanceof Error ? error.message : String(error)}`;
    if (ctx.hasUI) ctx.ui.notify(text, "error");
    else process.stderr.write(`${text}\n`);
  }

  pi.on("session_start", async (_event, ctx) => {
    const current = await sessionFor(ctx);
    await current
      .pluginLoaded({
        routerVersion: ROUTER_VERSION,
        piVersion: PI_VERSION,
        engine: SKELETON_ENGINE_NAME,
        defaultModel,
        policy: {
          version: policy.version,
          pricesVersion: policy.pricesVersion,
          sha256: policy.sha256,
        },
      })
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
      const input: Omit<RouteInput, "secondsSinceLastRequestStart" | "signals"> = {
        reason: request.reason,
        requestedThinkingLevel: request.thinkingLevel,
        previous:
          request.previous === undefined
            ? null
            : {
                model: { provider: request.previous.model.provider, id: request.previous.model.id },
                thinkingLevel: request.previous.thinkingLevel ?? null,
              },
        contextTokens: ctx.getContextUsage()?.tokens ?? null,
        messageCount: request.messages.length,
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
    (await sessionFor(ctx)).signals.turnEnd();
  });

  // A compaction rewrites the prompt prefix: the next call's cache is cold (BRIEF R5, SOURCES M17).
  pi.on("session_compact", async (_event, ctx) => {
    (await sessionFor(ctx)).noteCompaction();
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    await session?.close().catch((error: unknown) => {
      reportTraceFailure(ctx, error);
    });
    session = null;
  });
}
