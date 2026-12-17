import { Database } from "bun:sqlite";
import { describe, expect, it, spyOn } from "bun:test";
import {
  GlobalAgentContext,
  GLOBAL_AGENT_CONTEXT_MAX_CHARS,
  type ServerPushEvent,
  WorkspaceSnapshot,
} from "@scuttle/contracts";
import { AgentId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import {
  nextGlobalAgentContextContent,
  readGlobalAgentContext,
  writeGlobalAgentContext,
} from "../../src/services/agent/globalAgentContextStore.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { apiRequest, runApp } from "../support/appRun.ts";
import { makeWaitUntil } from "../support/wait.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const waitUntil = makeWaitUntil(5_000);

const makeDb = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  return db;
};

describe("globalAgentContextStore", () => {
  it("reads an empty context, writes replace, appends lines, and caps overflow", () => {
    const db = makeDb();
    expect(readGlobalAgentContext(db)).toEqual({ content: "", updatedAt: null });

    const first = writeGlobalAgentContext(
      db,
      { content: "  Shared plan  " },
      "2026-12-16T01:00:00.000Z",
    );
    expect(first).toEqual({ content: "Shared plan", updatedAt: "2026-12-16T01:00:00.000Z" });
    expect(readGlobalAgentContext(db)).toEqual(first);

    const appended = writeGlobalAgentContext(
      db,
      { content: "Next step", mode: "append" },
      "2026-12-16T01:05:00.000Z",
    );
    expect(appended).toEqual({
      content: "Shared plan\nNext step",
      updatedAt: "2026-12-16T01:05:00.000Z",
    });

    const line = "x".repeat(99);
    const full = Array.from({ length: GLOBAL_AGENT_CONTEXT_MAX_CHARS / 100 + 1 }, () => line).join(
      "\n",
    );
    const next = nextGlobalAgentContextContent(`first line\n${full}`, {
      content: "newest",
      mode: "append",
    });
    expect(next.length).toBeLessThanOrEqual(GLOBAL_AGENT_CONTEXT_MAX_CHARS);
    expect(next.endsWith("\nnewest")).toBe(true);
    expect(next).not.toContain("first line");
    expect(next.startsWith("x")).toBe(true);
  });
});

describe("global agent context HTTP routes", () => {
  it("serves GET/PUT, publishes globalAgentContext.updated, and includes it in the workspace", async () => {
    await runApp((events, runtime) =>
      Effect.promise(async () => {
        const expectResponse = (response: Response | null): Response => {
          expect(response).not.toBeNull();
          if (response === null) throw new Error("Expected an HTTP response.");
          return response;
        };
        const get = async () => {
          const response = expectResponse(
            await runtime.runPromise(apiRequest("GET", "/api/global-agent-context")),
          );
          expect(response.status).toBe(200);
          return Schema.decodeUnknownSync(GlobalAgentContext)(await response.json());
        };
        const put = async (body: unknown) => {
          const response = expectResponse(
            await runtime.runPromise(apiRequest("PUT", "/api/global-agent-context", body)),
          );
          return { status: response.status, response };
        };

        expect(await get()).toEqual({ content: "", updatedAt: null });

        const first = await put({ content: "# Shared\nCoordinate workers" });
        expect(first.status).toBe(200);
        const written = Schema.decodeUnknownSync(GlobalAgentContext)(await first.response.json());
        expect(written).toMatchObject({ content: "# Shared\nCoordinate workers" });
        expect(written.updatedAt).toBeString();
        expect(events.find((event) => event.kind === "globalAgentContext.updated")).toMatchObject({
          context: { content: "# Shared\nCoordinate workers" },
        });

        const second = await put({ content: "Append line", mode: "append" });
        expect(second.status).toBe(200);
        expect(
          Schema.decodeUnknownSync(GlobalAgentContext)(await second.response.json()),
        ).toMatchObject({ content: "# Shared\nCoordinate workers\nAppend line" });
        expect(await get()).toMatchObject({ content: "# Shared\nCoordinate workers\nAppend line" });

        const workspaceResponse = expectResponse(
          await runtime.runPromise(apiRequest("GET", "/api/workspace")),
        );
        expect(workspaceResponse.status).toBe(200);
        const workspace = Schema.decodeUnknownSync(WorkspaceSnapshot)(
          await workspaceResponse.json(),
        );
        expect(workspace.globalAgentContext).toMatchObject({
          content: "# Shared\nCoordinate workers\nAppend line",
        });

        const tooBig = await put({ content: "x".repeat(GLOBAL_AGENT_CONTEXT_MAX_CHARS + 1) });
        expect(tooBig.status).toBe(400);
      }),
    );
  });
});

const AuthoredAgentResult = Schema.Struct({
  agentId: AgentId,
  name: Schema.String,
  useGlobalContext: Schema.optionalKey(Schema.Boolean),
});

describe("global agent context injection and MCP tools", () => {
  const temp = useTempDirs();

  it("injects the shared context only for enabled agents, refreshes resumes on edit, and exposes MCP tools", async () => {
    const { repo } = temp.gitRepo("scuttle-global-context-");
    const prompts: HarnessTurnInput[] = [];
    const runSpy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        prompts.push(input);
        const providerSessionId = input.providerSessionId ?? "global-context-sess";
        input.emit({ kind: "session", providerSessionId });
        return { finalText: "ok", providerSessionId };
      },
    );
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000 }),
    );

    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const events: ServerPushEvent[] = [];
          (yield* EventBus.EventBus).subscribe((event) => events.push(event));
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;
          const project = yield* ProjectService.ProjectService;
          const createdProject = yield* project.create({ path: repo, name: "global-repo" });
          const created = yield* agents.create({
            projectId: createdProject.id,
            name: "Shared Agent",
            useGlobalContext: false,
          });
          expect(created.useGlobalContext).toBe(false);

          writeGlobalAgentContext(db, { content: "Shared plan alpha" }, "2026-12-16T00:00:00.000Z");

          const send = (agentId: AgentId, prompt: string) =>
            Effect.gen(function* () {
              yield* agents.sendTurn(agentId, { prompt });
              yield* Effect.promise(() =>
                waitUntil(() => prompts.some((p) => p.prompt.includes(prompt))),
              );
              yield* Effect.promise(() =>
                waitUntil(() =>
                  events.some(
                    (event) =>
                      event.kind === "turn.upserted" &&
                      event.turn.userMessage === prompt &&
                      event.turn.status === "completed",
                  ),
                ),
              );
              return prompts.findLast((p) => p.prompt.includes(prompt))!;
            });

          const disabled = yield* send(created.id, "Disabled turn");
          expect(disabled.prompt).not.toContain("<scuttle_global_context>");

          const updated = yield* agents.update(created.id, { useGlobalContext: true });
          expect(updated.useGlobalContext).toBe(true);

          const enabled = yield* send(created.id, "Enabled turn");
          expect(enabled.prompt).toContain("<scuttle_global_context>");
          expect(enabled.prompt).toContain(
            "Shared context enabled for this agent (readable/writable via scuttle_global_context_read and scuttle_global_context_write):",
          );
          expect(enabled.prompt).toContain("Shared plan alpha");

          const resumed = yield* send(created.id, "Resumed turn");
          expect(resumed.prompt).not.toContain("<scuttle_global_context>");

          writeGlobalAgentContext(db, { content: "Shared plan beta" });
          const refreshed = yield* send(created.id, "Refreshed turn");
          expect(refreshed.prompt).toContain("<scuttle_global_context>");
          expect(refreshed.prompt).toContain("Shared plan beta");
          expect(refreshed.prompt).not.toContain("Shared plan alpha");

          const deps = yield* buildScuttleMcpDeps;
          const ctx = {
            threadId: updated.primaryThreadId,
            projectId: createdProject.id,
            agentId: updated.id,
            createdAt: Date.now(),
            lastSeenAt: Date.now(),
          };
          const read = yield* Effect.promise(() =>
            deps.dispatchExtension("scuttle_global_context_read", {}, ctx),
          );
          expect(read.handled).toBe(true);
          expect(read.result).toMatchObject({
            content: "Shared plan beta",
            enabledForThisAgent: true,
          });

          const write = yield* Effect.promise(() =>
            deps.dispatchExtension(
              "scuttle_global_context_write",
              { content: "MCP line", mode: "append" },
              ctx,
            ),
          );
          expect(write.handled).toBe(true);
          expect(write.result).toMatchObject({
            content: "Shared plan beta\nMCP line",
            enabledForThisAgent: true,
          });
          expect(events.find((event) => event.kind === "globalAgentContext.updated")).toMatchObject(
            { context: { content: "Shared plan beta\nMCP line" } },
          );

          const defaulted = yield* agents.create({
            projectId: createdProject.id,
            name: "Default Agent",
          });
          expect(defaulted.useGlobalContext).toBe(true);
          const defaultedRead = yield* Effect.promise(() =>
            deps.dispatchExtension(
              "scuttle_global_context_read",
              {},
              { ...ctx, threadId: defaulted.primaryThreadId, agentId: defaulted.id },
            ),
          );
          expect(defaultedRead.result).toMatchObject({
            content: "Shared plan beta\nMCP line",
            enabledForThisAgent: true,
          });

          const authored = yield* Effect.promise(() =>
            deps.dispatchExtension(
              "scuttle_agent_create",
              {
                name: "Coordinator Two",
                purpose: "Coordinate workers from the shared context file.",
                instructionsMd: "# Coordinator\nRead the shared context.",
                useGlobalContext: true,
              },
              ctx,
            ),
          );
          expect(authored.handled).toBe(true);
          if (!authored.handled) throw new Error("Agent create extension was not wired.");
          const authoredResult = Schema.decodeUnknownSync(AuthoredAgentResult)(authored.result);
          expect(authoredResult.useGlobalContext).toBe(true);
          const authoredDetail = yield* agents.getDetail(authoredResult.agentId);
          expect(authoredDetail.agent.useGlobalContext).toBe(true);
        }),
      );
    } finally {
      runSpy.mockRestore();
      await runtime.dispose();
    }
  }, 30_000);
});
