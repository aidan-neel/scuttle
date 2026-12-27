import { Database } from "bun:sqlite";
import { describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  ModelPerformanceSummary,
  PerformanceSettings,
  type ServerPushEvent,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import {
  makeModelPerformanceService,
  ModelPerformanceService,
  readPerformanceTrackingEnabled,
} from "../../src/services/ModelPerformanceService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { removeDir } from "../support/removeDir.ts";

const CLAUDE = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-4-5",
};

const api = (path: string, method = "GET", body?: unknown) =>
  handleApiRequest(
    new Request(`http://127.0.0.1${path}`, {
      method,
      ...(body !== undefined
        ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    }),
    new URL(`http://127.0.0.1${path}`),
  );

const waitTurn = (events: ServerPushEvent[], prompt: string) =>
  Effect.promise(async () => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (
        events.some(
          (e) =>
            e.kind === "turn.upserted" &&
            e.turn.userMessage === prompt &&
            e.turn.status === "completed",
        )
      ) {
        return;
      }
      await Bun.sleep(15);
    }
    throw new Error(`Timed out waiting for turn "${prompt}"`);
  });

const makeTempDir = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-perf-toggle-"));
  NodeFS.writeFileSync(NodePath.join(dir, "README.md"), "hello\n");
  return dir;
};

describe("Performance tracking toggle", () => {
  it("persists trackingEnabled in scuttle_meta and skips recording when disabled", async () => {
    const db = new Database(":memory:");
    const published: ServerPushEvent[] = [];
    const fakeBus: EventBus.EventBus["Service"] = {
      publish: (event) =>
        Effect.sync(() => {
          published.push(event);
        }),
      publishSync: (event) => {
        published.push(event);
      },
      subscribe: () => () => undefined,
    };

    const service = makeModelPerformanceService(db, { eventBus: fakeBus });
    expect(service.isTrackingEnabledSync()).toBe(true);
    expect(await Effect.runPromise(service.getSettings())).toEqual({ trackingEnabled: true });
    expect((await Effect.runPromise(service.querySummary())).trackingEnabled).toBe(true);

    const disabled = await Effect.runPromise(service.setTrackingEnabled(false));
    expect(disabled).toEqual({ trackingEnabled: false });
    expect(service.isTrackingEnabledSync()).toBe(false);
    expect(readPerformanceTrackingEnabled(db)).toBe(false);
    expect(published).toEqual([{ kind: "perf.settings.updated", trackingEnabled: false }]);

    const skipped = await Effect.runPromise(
      service.recordMeasuredRunIfEnabled({
        providerId: "claude",
        model: "claude-sonnet-4-5",
        turnId: "turn-skipped",
        durationMs: 1000,
        outputTokens: 100,
      }),
    );
    expect(skipped).toBeNull();
    expect(
      await Effect.runPromise(service.getRunByTurnOrDelegation({ turnId: "turn-skipped" })),
    ).toBeNull();

    const reloaded = makeModelPerformanceService(db);
    expect(reloaded.isTrackingEnabledSync()).toBe(false);
    expect((await Effect.runPromise(reloaded.querySummary())).trackingEnabled).toBe(false);

    await Effect.runPromise(reloaded.setTrackingEnabled(true));
    const recorded = await Effect.runPromise(
      reloaded.recordMeasuredRunIfEnabled({
        providerId: "claude",
        model: "claude-sonnet-4-5",
        turnId: "turn-recorded",
        durationMs: 1000,
        outputTokens: 100,
      }),
    );
    expect(recorded).not.toBeNull();
    expect(recorded?.turnId).toBe("turn-recorded");
    db.close();
  });

  it("stops recording turns, omits perf MCP tools, and updates settings via HTTP", async () => {
    const dir = makeTempDir();
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (ctx) => {
      ctx.emit({ kind: "assistant.delta", text: "Done." });
      return {
        finalText: "Done.",
        costUsd: 0.05,
        usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0 },
      };
    });

    try {
      const layer = makeAppLayer({ dbPath: ":memory:" });
      const events: ServerPushEvent[] = [];

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const bus = yield* EventBus.EventBus;
            const unsub = bus.subscribe((event) => events.push(event));
            try {
              const projects = yield* ProjectService.ProjectService;
              const threads = yield* ThreadService.ThreadService;
              const perf = yield* ModelPerformanceService;
              const mcpDeps = yield* buildScuttleMcpDeps;
              const registry = makeMcpSessionRegistry();
              const handler = createScuttleMcpHandler({ registry, deps: mcpDeps });

              const getSettingsRes = yield* api("/api/performance/settings");
              expect(getSettingsRes?.status).toBe(200);
              expect(
                Schema.decodeUnknownSync(PerformanceSettings)(
                  yield* Effect.promise(() => getSettingsRes!.json()),
                ),
              ).toEqual({ trackingEnabled: true });

              const putOffRes = yield* api("/api/performance/settings", "PUT", {
                trackingEnabled: false,
              });
              expect(putOffRes?.status).toBe(200);
              expect(
                Schema.decodeUnknownSync(PerformanceSettings)(
                  yield* Effect.promise(() => putOffRes!.json()),
                ),
              ).toEqual({ trackingEnabled: false });
              expect(
                events.some(
                  (e) => e.kind === "perf.settings.updated" && e.trackingEnabled === false,
                ),
              ).toBe(true);

              const proj = yield* projects.create({ path: dir, name: "perf-off" });
              const created = yield* threads.create({
                projectId: proj.id,
                prompt: "Turn while disabled",
                runtime: "local",
                branch: "main",
                modelSelection: CLAUDE,
              });
              yield* waitTurn(events, "Turn while disabled");

              const t1Id = created.turns[0]!.id;
              expect(yield* perf.getRunByTurnOrDelegation({ turnId: t1Id })).toBeNull();
              expect(events.filter((e) => e.kind === "perf.recorded")).toHaveLength(0);

              const summaryRes = yield* api("/api/performance?days=7");
              expect(summaryRes?.status).toBe(200);
              const summary = Schema.decodeUnknownSync(ModelPerformanceSummary)(
                yield* Effect.promise(() => summaryRes!.json()),
              );
              expect(summary.trackingEnabled).toBe(false);
              expect(summary.recentRuns).toHaveLength(0);

              const RpcToolSearchSchema = Schema.Struct({
                result: Schema.Struct({
                  structuredContent: Schema.Struct({
                    tools: Schema.Array(Schema.Struct({ name: Schema.String })),
                  }),
                }),
              });
              const searchPerfTools = {
                name: "scuttle_tool_search",
                arguments: { query: "select:scuttle_perf_record,scuttle_perf_query" },
              };
              const RpcToolCallSchema = Schema.Struct({
                result: Schema.Struct({
                  isError: Schema.Boolean,
                  structuredContent: Schema.Record(Schema.String, Schema.Unknown),
                }),
              });

              const token = registry.issueToken({
                threadId: created.thread.id,
                projectId: proj.id,
                providerId: "claude",
              });
              const rpc = (id: number, method: string, params?: Record<string, unknown>) =>
                Effect.promise(async () => {
                  const res = await handler(
                    new Request("http://127.0.0.1/mcp", {
                      method: "POST",
                      headers: {
                        "content-type": "application/json",
                        authorization: token.authorizationHeader,
                      },
                      body: JSON.stringify({
                        jsonrpc: "2.0",
                        id,
                        method,
                        ...(params ? { params } : {}),
                      }),
                    }),
                  );
                  return await res.json();
                });

              const listWhileOff = Schema.decodeUnknownSync(RpcToolSearchSchema)(
                yield* rpc(1, "tools/call", searchPerfTools),
              );
              const offTools = listWhileOff.result.structuredContent.tools.map((t) => t.name);
              expect(offTools).not.toContain("scuttle_perf_record");
              expect(offTools).not.toContain("scuttle_perf_query");

              const queryWhileOff = Schema.decodeUnknownSync(RpcToolCallSchema)(
                yield* rpc(2, "tools/call", {
                  name: "scuttle_perf_query",
                  arguments: {},
                }),
              );
              expect(queryWhileOff.result.isError).toBe(true);

              const capsWhileOff = Schema.decodeUnknownSync(RpcToolCallSchema)(
                yield* rpc(3, "tools/call", {
                  name: "scuttle_capabilities",
                  arguments: {},
                }),
              );
              expect(capsWhileOff.result.structuredContent.performanceHighlights).toBeUndefined();

              const putOnRes = yield* api("/api/performance/settings", "PUT", {
                trackingEnabled: true,
              });
              expect(putOnRes?.status).toBe(200);

              const listWhileOn = Schema.decodeUnknownSync(RpcToolSearchSchema)(
                yield* rpc(4, "tools/call", searchPerfTools),
              );
              const onTools = listWhileOn.result.structuredContent.tools.map((t) => t.name);
              expect(onTools).toContain("scuttle_perf_record");
              expect(onTools).toContain("scuttle_perf_query");

              const t2 = yield* threads.sendTurn(created.thread.id, {
                prompt: "Turn while enabled",
              });
              yield* waitTurn(events, "Turn while enabled");
              expect(yield* perf.getRunByTurnOrDelegation({ turnId: t2.id })).not.toBeNull();
              expect(events.filter((e) => e.kind === "perf.recorded")).toHaveLength(1);
            } finally {
              unsub();
            }
          }).pipe(Effect.provide(layer)),
        ),
      );
    } finally {
      spy.mockRestore();
      removeDir(dir);
    }
  });
});
