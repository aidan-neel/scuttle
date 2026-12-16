import type { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { makeMcpReadCache } from "../../src/mcp/mcpReadCache.ts";
import { createScuttleMcpHandler } from "../../src/mcp/ScuttleMcpServer.ts";
import { listSessionTools } from "../../src/mcp/sessionTools.ts";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { isAskModeAllowedScuttleTool } from "../../src/providers/scuttleToolApproval.ts";
import { withHarness } from "../support/scuttleMcpHarness.ts";
import { decodeHistoryEnvelope } from "../support/threadHistoryMcpSupport.ts";
import { useSharedApp } from "../support/sharedApp.ts";
import {
  insertHistoryAgent,
  insertHistoryProject,
  insertHistoryThread,
  insertHistoryTurn,
  insertHistoryWorkerDelegation,
} from "../support/threadHistoryFixtures.ts";

type SearchMatch = {
  readonly threadId: string;
  readonly title: string;
  readonly source: string;
  readonly snippet: string;
  readonly matchedAt: string;
  readonly turnId?: string;
};

const seedSearchHistory = (db: Database, suffix: string) => {
  const projectId = `p-search-${suffix}`;
  const agentId = `${projectId}-agent-a`;
  insertHistoryProject(db, projectId, "Search");
  const agentThread = `${projectId}-agent`;
  const workerThread = `${projectId}-worker`;
  const otherAgentThread = `${projectId}-other-agent`;
  const plainThread = `${projectId}-thread`;

  insertHistoryThread(db, {
    id: agentThread,
    projectId,
    projectName: "Search",
    title: "Deploy checklist",
    updatedAt: "2026-12-06T10:00:00.000Z",
    branch: "feat/deploy",
  });
  insertHistoryAgent(db, { id: agentId, projectId, primaryThreadId: agentThread });
  insertHistoryThread(db, {
    id: workerThread,
    projectId,
    projectName: "Search",
    title: "Worker investigation",
    updatedAt: "2026-12-04T10:00:00.000Z",
    branch: "fix/worker",
  });
  insertHistoryWorkerDelegation(db, {
    id: `${projectId}-delegation`,
    agentId,
    parentThreadId: agentThread,
    childThreadId: workerThread,
    title: "Worker investigation",
  });
  insertHistoryThread(db, {
    id: otherAgentThread,
    projectId,
    projectName: "Search",
    title: "Release notes",
    updatedAt: "2026-12-02T10:00:00.000Z",
  });
  insertHistoryAgent(db, {
    id: `${projectId}-agent-b`,
    projectId,
    primaryThreadId: otherAgentThread,
  });
  insertHistoryThread(db, {
    id: plainThread,
    projectId,
    projectName: "Search",
    title: "Archived habit notes",
    updatedAt: "2026-12-07T10:00:00.000Z",
  });

  const turns = [
    {
      id: `${agentThread}-turn-1`,
      threadId: agentThread,
      seq: 1,
      userMessage: "We need PATTERN analysis on deploy failures",
      assistantMessage: "Assistant PATTERN summary",
      startedAt: "2026-12-01T10:00:00.000Z",
    },
    {
      id: `${agentThread}-turn-2`,
      threadId: agentThread,
      seq: 2,
      userMessage: "Please check the rollback habit",
      assistantMessage: "Here is the rollback response",
      startedAt: "2026-12-03T10:00:00.000Z",
    },
    {
      id: `${agentThread}-turn-3`,
      threadId: agentThread,
      seq: 3,
      userMessage: "Another habit: check staging",
      assistantMessage: "Will do",
      startedAt: "2026-12-06T10:00:00.000Z",
    },
    {
      id: `${workerThread}-turn-1`,
      threadId: workerThread,
      seq: 1,
      userMessage: "User habit mentions worker",
      assistantMessage: "worker reply",
      startedAt: "2026-12-04T10:00:00.000Z",
    },
    {
      id: `${otherAgentThread}-turn-1`,
      threadId: otherAgentThread,
      seq: 1,
      userMessage: "Different habit in agent B",
      assistantMessage: "ok",
      startedAt: "2026-12-02T10:00:00.000Z",
    },
    {
      id: `${plainThread}-turn-1`,
      threadId: plainThread,
      seq: 1,
      userMessage: "Standalone habit content",
      assistantMessage: "plain reply",
      startedAt: "2026-12-07T10:00:00.000Z",
    },
  ];
  for (const turn of turns) insertHistoryTurn(db, turn);

  return { projectId, agentId, agentThread, workerThread, otherAgentThread, plainThread };
};

const describeSearch = () => {
  const app = useSharedApp("scuttle-thread-search-", { inMemoryDb: true });

  return async () => {
    const { db } = await app.run(SqliteDatabase);
    const seeded = seedSearchHistory(db, crypto.randomUUID());
    const deps = await app.run(buildScuttleMcpDeps);
    const registry = makeMcpSessionRegistry();
    const handler = createScuttleMcpHandler({ registry, deps });
    const token = registry.issueToken({
      threadId: seeded.agentThread,
      projectId: seeded.projectId,
    });
    const search = async (args: Record<string, unknown>) => {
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
            params: { name: "scuttle_thread_search", arguments: args },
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
      return result.structuredContent as {
        readonly query: string;
        readonly projectId: string | null;
        readonly matches: ReadonlyArray<SearchMatch>;
      };
    };
    return { ...seeded, db, search };
  };
};

describe("scuttle_thread_search pattern analysis filters", () => {
  const setupSearch = describeSearch();

  it("pulls multiple matches per thread with maxMatchesPerThread and defaults to one", async () => {
    const { search, agentThread, workerThread, otherAgentThread, plainThread } =
      await setupSearch();

    const defaultResult = await search({ query: "habit" });
    expect(defaultResult.matches).toHaveLength(4);
    expect(new Set(defaultResult.matches.map((match) => match.threadId))).toEqual(
      new Set([agentThread, workerThread, otherAgentThread, plainThread]),
    );

    const multi = await search({ query: "habit", maxMatchesPerThread: 5, limit: 20 });
    const agentMatches = multi.matches.filter((match) => match.threadId === agentThread);
    expect(agentMatches).toHaveLength(2);
    expect(agentMatches.map((match) => match.turnId).toSorted()).toEqual(
      [`${agentThread}-turn-2`, `${agentThread}-turn-3`].toSorted(),
    );
    expect(multi.matches).toHaveLength(5);
  });

  it("filters by source user, assistant, and title", async () => {
    const { search, agentThread, plainThread } = await setupSearch();

    const userOnly = await search({ query: "rollback", source: "user" });
    expect(userOnly.matches).toHaveLength(1);
    expect(userOnly.matches[0]).toMatchObject({
      threadId: agentThread,
      source: "user",
    });
    expect(userOnly.matches[0]?.snippet).toContain("Please check the rollback habit");

    const assistantOnly = await search({ query: "rollback", source: "assistant" });
    expect(assistantOnly.matches).toHaveLength(1);
    expect(assistantOnly.matches[0]).toMatchObject({
      threadId: agentThread,
      source: "assistant",
    });
    expect(assistantOnly.matches[0]?.snippet).toContain("Here is the rollback response");

    const titleOnly = await search({ query: "habit", source: "title" });
    expect(titleOnly.matches).toHaveLength(1);
    expect(titleOnly.matches[0]).toMatchObject({
      threadId: plainThread,
      title: "Archived habit notes",
      source: "title",
    });
  });

  it("filters by since/until, threadRole, and agentId", async () => {
    const { search, agentThread, workerThread, agentId } = await setupSearch();

    const range = await search({
      query: "habit",
      since: "2026-12-04T00:00:00Z",
      until: "2026-12-06T23:59:59Z",
      maxMatchesPerThread: 5,
    });
    expect(new Set(range.matches.map((match) => match.threadId))).toEqual(
      new Set([workerThread, agentThread]),
    );
    expect(range.matches).toHaveLength(2);
    expect(
      range.matches.every(
        (match) =>
          match.matchedAt >= "2026-12-04T00:00:00.000Z" &&
          match.matchedAt <= "2026-12-06T23:59:59.000Z",
      ),
    ).toBe(true);

    const workerOnly = await search({ query: "habit", threadRole: "worker" });
    expect(workerOnly.matches.map((match) => match.threadId)).toEqual([workerThread]);

    const agentAOnly = await search({
      query: "habit",
      agentId,
      maxMatchesPerThread: 5,
    });
    expect(new Set(agentAOnly.matches.map((match) => match.threadId))).toEqual(
      new Set([agentThread, workerThread]),
    );
    expect(agentAOnly.matches).toHaveLength(3);

    const agentPrimaryOnly = await search({
      query: "habit",
      threadRole: "agent-primary",
      agentId,
      maxMatchesPerThread: 5,
    });
    expect(new Set(agentPrimaryOnly.matches.map((match) => match.threadId))).toEqual(
      new Set([agentThread]),
    );
    expect(agentPrimaryOnly.matches).toHaveLength(2);
  });
});

describe("thread search MCP access and discovery", () => {
  const state = { count: 0 };

  it("allow-lists scuttle_thread_search in ask mode directly and through scuttle_tool_call", () => {
    expect(
      isAskModeAllowedScuttleTool("mcp__scuttle__scuttle_thread_search", { query: "habit" }),
    ).toBe(true);
    expect(
      isAskModeAllowedScuttleTool("mcp__scuttle__scuttle_tool_call", {
        name: "scuttle_thread_search",
        arguments: { query: "habit" },
      }),
    ).toBe(true);
  });

  it("caches scuttle_thread_search results as a read-only tool", () =>
    withHarness(
      async ({ callTool }) => {
        const first = await callTool(1, "scuttle_thread_search", { query: "habit" });
        const second = await callTool(2, "scuttle_thread_search", { query: "habit" });
        expect(state.count).toBe(1);
        expect(second.structuredContent).toEqual(first.structuredContent);
      },
      (db) => ({
        readCache: makeMcpReadCache(db),
        dispatchExtension: async (name, args) => {
          if (name !== "scuttle_thread_search") return { handled: false as const };
          state.count += 1;
          return {
            handled: true as const,
            result: { query: args.query, matches: [{ source: "user" }] },
          };
        },
      }),
    ));

  it("highlights thread and chat history tools in scuttle_tool_search discovery", () => {
    const discovery = listSessionTools(SCUTTLE_MCP_TOOLS, { agentId: "agent-1" }).find(
      (tool) => tool.name === "scuttle_tool_search",
    );
    expect(discovery?.description).toContain(
      "thread and chat history (scuttle_thread_list, scuttle_thread_read, scuttle_thread_search)",
    );
  });
});
