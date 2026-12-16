import type { Database } from "bun:sqlite";
import * as Schema from "effect/Schema";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { useSharedApp } from "./sharedApp.ts";
import {
  insertHistoryActivity,
  insertHistoryApproval,
  insertHistoryProject,
  insertHistoryThread,
  insertHistoryTurn,
} from "./threadHistoryFixtures.ts";

export const decodeHistoryEnvelope = Schema.decodeUnknownSync(
  Schema.Struct({
    jsonrpc: Schema.Literal("2.0"),
    id: Schema.Union([Schema.Number, Schema.String, Schema.Null]),
    result: Schema.optionalKey(
      Schema.Struct({
        content: Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.String })),
        structuredContent: Schema.Record(Schema.String, Schema.Unknown),
        isError: Schema.Boolean,
      }),
    ),
    error: Schema.optionalKey(Schema.Struct({ code: Schema.Number, message: Schema.String })),
  }),
);

export const useHistoryMcpApp = () => {
  const app = useSharedApp("scuttle-thread-history-", { inMemoryDb: true });

  return async (projectId: string) => {
    const { db } = await app.run(SqliteDatabase);
    const deps = await app.run(buildScuttleMcpDeps);
    const registry = makeMcpSessionRegistry();
    const handler = createScuttleMcpHandler({ registry, deps });
    const token = registry.issueToken({
      threadId: "caller-thread",
      projectId,
    });
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await handler(
        new Request("http://scuttle.local/mcp", {
          method: "POST",
          headers: {
            authorization: token.authorizationHeader,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        }),
      );
      const envelope = decodeHistoryEnvelope(await response.json());
      if (envelope.error !== undefined) throw new Error(envelope.error.message);
      const result = envelope.result;
      if (result === undefined) throw new Error("Missing tool result.");
      if (result.isError) {
        throw new Error(result.content.map((entry) => entry.text).join("\n"));
      }
      return result.structuredContent;
    };
    return { db, call };
  };
};

export const seedHistoryTurns = (db: Database, projectId: string, threadId: string) => {
  insertHistoryProject(db, projectId, "History");
  insertHistoryThread(db, {
    id: threadId,
    projectId,
    title: "Long history",
    updatedAt: "2026-12-10T10:00:00.000Z",
  });
  for (let seq = 1; seq <= 5; seq += 1) {
    insertHistoryTurn(db, {
      id: `${threadId}-turn-${seq}`,
      threadId,
      seq,
      userMessage: `prompt ${seq}`,
      assistantMessage: `reply ${seq}`,
      startedAt: `2026-12-10T10:0${seq}:00.000Z`,
      thinkingText: `thinking ${seq}`,
      finalReport: seq === 1 ? "FINAL 1" : undefined,
    });
    insertHistoryActivity(db, {
      id: `${threadId}-activity-${seq}`,
      threadId,
      turnId: `${threadId}-turn-${seq}`,
      seq: 1,
      kind: seq === 1 ? "thinking" : "command",
      label: `Activity ${seq}`,
    });
    if (seq === 1) {
      insertHistoryActivity(db, {
        id: `${threadId}-activity-1-command`,
        threadId,
        turnId: `${threadId}-turn-1`,
        seq: 2,
        kind: "command",
        label: "Command 1",
      });
    }
  }
  insertHistoryApproval(db, {
    id: `${threadId}-approval`,
    threadId,
    turnId: `${threadId}-turn-1`,
  });
};

export const historyTurnPositions = (result: Record<string, unknown>) =>
  (result.turns as ReadonlyArray<Record<string, unknown>>).map((turn) => Number(turn.position));
