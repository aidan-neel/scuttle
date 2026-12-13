import { Database } from "bun:sqlite";
import type { ScuttleVizSpec } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler, type ScuttleMcpDeps } from "../../src/mcp/ScuttleMcpServer.ts";
import { formatThreadLink } from "../../src/services/agent/agentLinks.ts";
import { makeModelPerformanceService } from "../../src/services/ModelPerformanceService.ts";

export const decodeRpc = Schema.decodeUnknownSync(
  Schema.Struct({
    jsonrpc: Schema.Literal("2.0"),
    id: Schema.Union([Schema.String, Schema.Number, Schema.Null]),
    result: Schema.optionalKey(Schema.Unknown),
    error: Schema.optionalKey(Schema.Struct({ code: Schema.Number, message: Schema.String })),
  }),
);
const decodeToolResult = Schema.decodeUnknownSync(
  Schema.Struct({
    content: Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.String })),
    structuredContent: Schema.Record(Schema.String, Schema.Unknown),
    isError: Schema.Boolean,
  }),
);

interface DelEntry {
  delegationId: string;
  childThreadId: string;
  status: string;
  providerId: string;
  model: string;
}

const makeHarness = (overrides?: (db: Database) => Partial<ScuttleMcpDeps>) => {
  const db = new Database(":memory:");
  let nowMs = Date.parse("2026-11-27T12:00:00.000Z");
  const perfService = makeModelPerformanceService(db, { now: () => nowMs });
  const registry = makeMcpSessionRegistry({ now: () => nowMs });
  const vizStore = new Map<string, { title: string; spec: ScuttleVizSpec }>();
  const delegations = new Map<string, DelEntry>();
  let vizSeq = 0;
  let delSeq = 0;
  const extensionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

  const deps: ScuttleMcpDeps = {
    renderViz: (ctx, spec) => {
      const vizId = `viz-${++vizSeq}`;
      vizStore.set(vizId, { title: spec.title, spec });
      return {
        vizId,
        title: spec.title,
        mode: spec.mode,
        threadId: ctx.threadId,
        createdAt: new Date(nowMs).toISOString(),
      };
    },
    updateViz: (_ctx, input) => {
      const existing = vizStore.get(input.vizId);
      if (!existing) throw new Error(`Visualization ${input.vizId} not found.`);
      const nextSpec = input.spec ?? existing.spec;
      const nextTitle = input.title ?? input.spec?.title ?? existing.title;
      vizStore.set(input.vizId, { title: nextTitle, spec: nextSpec });
      return { vizId: input.vizId, title: nextTitle, updatedAt: new Date(nowMs).toISOString() };
    },
    recordPerf: (_ctx, input) => Effect.runPromise(perfService.rateRun(input)),
    queryPerf: (_ctx, input) => Effect.runPromise(perfService.querySummary(input)),
    getCapabilities: (_ctx, input) => ({
      providers: [
        { id: "claude-work", kind: "claude", models: ["claude-sonnet-4-5"] },
        { id: "acp-codex", kind: "codex", models: ["gpt-5.3-codex"] },
      ],
      performanceHighlights: input.category ? [`Highlights for ${input.category}`] : ["9.2/10"],
    }),
    delegateTask: async (_ctx, input) => {
      const n = ++delSeq;
      const delegationId = `del-${n}`;
      const childThreadId = `thread-child-${n}`;
      const providerId = input.providerId ?? "claude-work";
      const model = input.model ?? "claude-sonnet-4-5";
      delegations.set(delegationId, {
        delegationId,
        childThreadId,
        status: "running",
        providerId,
        model,
      });
      await Effect.runPromise(
        perfService.recordMeasuredRun({
          providerId,
          model,
          delegationId,
          threadId: childThreadId,
          durationMs: 4200,
          firstTokenMs: 200,
          inputTokens: 1500,
          outputTokens: 800,
          cacheReadTokens: 300,
          costUsd: 0.042,
        }),
      );
      const link = formatThreadLink(input.title, childThreadId);
      const modelSource = "arguments" as const;
      return {
        delegationId,
        childThreadId,
        status: "running",
        title: input.title,
        link,
        modelSource,
      };
    },
    delegateSeats: (_ctx, { role }) => ({ multiSeat: true, role, delegations: [], links: [] }),
    getTaskStatus: async (_ctx, input) => {
      const entry = input.delegationId
        ? delegations.get(input.delegationId)
        : [...delegations.values()].find((d) => d.childThreadId === input.childThreadId);
      if (!entry) throw new Error("Delegation not found.");
      const run = await Effect.runPromise(
        perfService.getRunByTurnOrDelegation({ delegationId: entry.delegationId }),
      );
      return {
        delegationId: entry.delegationId,
        childThreadId: entry.childThreadId,
        status: entry.status,
        link: formatThreadLink("Subagent", entry.childThreadId),
        providerId: entry.providerId,
        model: entry.model,
        summary: "Completed",
        ...(run
          ? {
              telemetry: {
                scope: "latestRun" as const,
                tokensPerSecond: run.tokensPerSecond,
                durationMs: run.durationMs,
                costUsd: run.costUsd,
                inputTokens: run.inputTokens,
                outputTokens: run.outputTokens,
                cacheReadTokens: run.cacheReadTokens,
                ...(run.firstTokenMs !== undefined ? { firstTokenMs: run.firstTokenMs } : {}),
                runCount: 1,
                totalCostUsd: run.costUsd,
              },
            }
          : {}),
      };
    },
    cancelTask: (_ctx, input) => {
      const entry = delegations.get(input.delegationId);
      if (!entry) throw new Error(`Delegation ${input.delegationId} not found.`);
      entry.status = "canceled";
      return { delegationId: entry.delegationId, status: "canceled" };
    },
    listThreads: (ctx, input) => ({
      projectId: input.allProjects ? null : (input.projectId ?? ctx.projectId),
      threads: [{ id: ctx.threadId, title: "Parent thread" }],
    }),
    readThread: (_ctx, input) => ({
      threadId: input.threadId,
      turnLimit: input.turnLimit ?? 10,
      turns: [{ id: "turn-1", summary: "Analyzed MCP server requirements" }],
    }),
    askUser: (_ctx, input) => ({
      answered: true,
      dismissed: false,
      answers: Object.fromEntries(
        input.questions.map((q, i) => [
          q.id || q.header || `q${i + 1}`,
          q.multiSelect ? [q.options[0]!.label] : q.options[0]!.label,
        ]),
      ),
    }),
    dispatchExtension: async (name, args) => {
      extensionCalls.push({ name, args });
      return { handled: true, result: [{ id: "a" }] };
    },
    ...overrides?.(db),
  };

  const handler = createScuttleMcpHandler({ registry, deps });
  const issued = registry.issueToken({
    threadId: "thread-parent-1",
    projectId: "proj-1",
    agentId: "agent-1",
    providerId: "claude-work",
  });

  const rpc = async (
    body: unknown,
    auth: string | null = issued.authorizationHeader,
    extraHeaders?: Record<string, string>,
  ) => {
    const res = await handler(
      new Request("http://scuttle.local/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(auth !== null ? { authorization: auth } : {}),
          ...extraHeaders,
        },
        body: JSON.stringify(body),
      }),
    );
    const envelope = res.status === 202 || res.status === 204 ? null : decodeRpc(await res.json());
    return { res, envelope };
  };

  const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
    const { envelope } = await rpc({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    });
    return decodeToolResult(envelope?.result);
  };

  return { db, registry, vizStore, extensionCalls, handler, issued, rpc, callTool };
};

export const withHarness = async (
  fn: (h: ReturnType<typeof makeHarness>) => Promise<void>,
  overrides?: (db: Database) => Partial<ScuttleMcpDeps>,
) => {
  const h = makeHarness(overrides);
  try {
    await fn(h);
  } finally {
    h.db.close();
  }
};
