import { describe, expect, it } from "bun:test";
import type { ActivityItem } from "@scuttle/contracts";
import { ActivityId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { makeMcpReadCache } from "../../src/mcp/mcpReadCache.ts";
import type { ScuttleMcpDeps } from "../../src/mcp/ScuttleMcpServer.ts";
import { LiveActivityBuffer } from "../../src/services/liveActivityBuffer.ts";
import { withHarness } from "../support/scuttleMcpHarness.ts";

const countingListThreads = () => {
  const state = { calls: 0 };
  const listThreads: ScuttleMcpDeps["listThreads"] = (session) => {
    state.calls += 1;
    return {
      projectId: session.projectId,
      threads: [{ id: `thread-${state.calls}`, title: "Cached" }],
    };
  };
  return { state, listThreads };
};

const activityItem = (): ActivityItem => ({
  id: ActivityId.make("activity-1"),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-parent-1"),
  kind: "tool",
  label: "Read",
  activeLabel: "Reading",
  status: "running",
  startedAt: "2026-12-13T10:00:00.000Z",
});

describe("MCP read-only tool cache", () => {
  it("serves a repeated read-only call from cache without running the backend", () => {
    const { state, listThreads } = countingListThreads();

    return withHarness(
      async ({ callTool }) => {
        const first = await callTool(1, "scuttle_thread_list", {});
        const second = await callTool(2, "scuttle_thread_list", {});

        expect(state.calls).toBe(1);
        expect(second.structuredContent).toEqual(first.structuredContent);
      },
      (db) => ({ readCache: makeMcpReadCache(db), listThreads }),
    );
  });

  it("invalidates the entry when any database write lands", () => {
    const { state, listThreads } = countingListThreads();

    return withHarness(
      async ({ db, callTool }) => {
        await callTool(1, "scuttle_thread_list", {});
        expect(state.calls).toBe(1);

        db.run("CREATE TABLE cache_probe (value INTEGER)");
        db.run("INSERT INTO cache_probe VALUES (1)");

        const second = await callTool(2, "scuttle_thread_list", {});
        expect(state.calls).toBe(2);
        expect(second.structuredContent).toMatchObject({ threads: [{ id: "thread-2" }] });
      },
      (db) => ({ readCache: makeMcpReadCache(db), listThreads }),
    );
  });

  it("invalidates the entry when a live event changes in-memory state", () => {
    const { state, listThreads } = countingListThreads();

    return withHarness(
      async ({ db, callTool }) => {
        await callTool(1, "scuttle_thread_list", {});
        const buffer = new LiveActivityBuffer(db, 60_000);
        try {
          buffer.insert(1, activityItem());
          await callTool(2, "scuttle_thread_list", {});
        } finally {
          buffer.dispose();
        }

        expect(state.calls).toBe(2);
      },
      (db) => ({ readCache: makeMcpReadCache(db), listThreads }),
    );
  });

  it("keeps different sessions apart", () => {
    const { state, listThreads } = countingListThreads();

    return withHarness(
      async ({ callTool, registry, rpc }) => {
        await callTool(1, "scuttle_thread_list", {});
        const other = registry.issueToken({ threadId: "thread-other", projectId: "project-2" });
        await rpc(
          {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "scuttle_thread_list", arguments: {} },
          },
          other.authorizationHeader,
        );

        expect(state.calls).toBe(2);
      },
      (db) => ({ readCache: makeMcpReadCache(db), listThreads }),
    );
  });

  it("keeps different arguments to one tool apart", () => {
    const reads = { calls: 0 };
    const readThread: ScuttleMcpDeps["readThread"] = (_session, input) => {
      reads.calls += 1;
      return { threadId: input.threadId };
    };

    return withHarness(
      async ({ callTool }) => {
        await callTool(10, "scuttle_thread_read", { threadId: "a" });
        await callTool(11, "scuttle_thread_read", { threadId: "a" });
        await callTool(12, "scuttle_thread_read", { threadId: "b" });

        expect(reads.calls).toBe(2);
      },
      (db) => ({ readCache: makeMcpReadCache(db), readThread }),
    );
  });

  it("does not cache a failed call", () => {
    const failures = { calls: 0 };
    const listThreads: ScuttleMcpDeps["listThreads"] = () => {
      failures.calls += 1;
      throw new Error("database is gone");
    };

    return withHarness(
      async ({ rpc }) => {
        const failed = await rpc({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "scuttle_thread_list", arguments: {} },
        });
        expect(failed.envelope?.result).toMatchObject({ isError: true });
        expect(failures.calls).toBe(1);

        await rpc({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "scuttle_thread_list", arguments: {} },
        });
        expect(failures.calls).toBe(2);
      },
      (db) => ({ readCache: makeMcpReadCache(db), listThreads }),
    );
  });
});
