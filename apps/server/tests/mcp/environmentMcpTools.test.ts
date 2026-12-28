import { describe, expect, it } from "bun:test";
import {
  EnvironmentHandoffId,
  EnvironmentId,
  type LinkedEnvironment,
  type MoveEnvironmentInput,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import {
  dispatchEnvironmentMcpTool,
  type EnvironmentMcpDeps,
} from "../../src/mcp/environmentMcpTools.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { makeOrchestrationHarness, session } from "../support/threadOrchestrationHarness.ts";

const LAPTOP: LinkedEnvironment = {
  id: EnvironmentId.make("env-laptop"),
  name: "Laptop",
  hostname: "laptop.local",
  os: "darwin",
  arch: "arm64",
  scuttleVersion: "0.3.0",
  status: "online",
  localServer: "up",
  lastSeenAt: "2026-12-07T12:00:00.000Z",
  createdAt: "2026-11-01T00:00:00.000Z",
};

const makeDeps = (queued: "queued" | "unchanged" = "queued") => {
  const harness = makeOrchestrationHarness();
  const thread = harness.addThread("t-move", { title: "Port the parser" });
  const caller = readThreadById(harness.db, session.threadId)!;
  const moves: Array<[string, MoveEnvironmentInput]> = [];
  const calls: Array<["move" | "message", string, unknown]> = [];
  const deps: EnvironmentMcpDeps = {
    listEnvironments: async () => ({ environments: [LAPTOP] }),
    moveThread: async (threadId, input) => {
      moves.push([threadId, input]);
      return {
        thread: {
          ...readThreadById(harness.db, threadId)!,
          environment: { id: LAPTOP.id, name: "Laptop" },
        },
        handoff: {
          id: EnvironmentHandoffId.make("handoff-1"),
          threadId: thread.id,
          afterTurnId: null,
          from: null,
          to: { id: LAPTOP.id, name: "Laptop" },
          fromCwd: "/tmp/scuttle",
          toCwd: "~/scuttle",
          summary: "Parser half done.",
          createdAt: "2026-12-07T12:00:00.000Z",
        },
      };
    },
    queueMove: async (threadId, input) => {
      calls.push(["move", threadId, input]);
      const to = { id: LAPTOP.id, name: "Laptop" };
      const pendingEnvironmentMove = { to, queuedAt: "2026-12-07T12:00:00.000Z" };
      return { kind: queued, thread: { ...caller, pendingEnvironmentMove } };
    },
    setMoveMessage: async (threadId, message) => {
      calls.push(["message", threadId, message]);
    },
  };
  return { deps, moves, calls };
};

describe("environment MCP tools", () => {
  it("lists linked environments with their online status", async () => {
    const { deps } = makeDeps();
    const result = await dispatchEnvironmentMcpTool("scuttle_environment_links", {}, session, deps);

    expect(result).toEqual({
      environments: [
        {
          environmentId: "env-laptop",
          name: "Laptop",
          hostname: "laptop.local",
          os: "darwin",
          arch: "arm64",
          scuttleVersion: "0.3.0",
          status: "online",
          localServer: "up",
          lastSeenAt: "2026-12-07T12:00:00.000Z",
        },
      ],
    });
  });

  it("hands a thread off to a linked environment through the environment mover", async () => {
    const { deps, moves } = makeDeps();
    const result = await dispatchEnvironmentMcpTool(
      "scuttle_thread_handoff",
      { threadId: "t-move", targetEnvironmentId: "env-laptop", targetCwd: "~/scuttle" },
      session,
      deps,
    );

    expect(moves).toEqual([
      [ThreadId.make("t-move"), { targetEnvironmentId: LAPTOP.id, targetCwd: "~/scuttle" }],
    ]);
    expect(result).toMatchObject({
      threadId: "t-move",
      from: "This machine",
      to: "Laptop",
      toCwd: "~/scuttle",
      handoffId: "handoff-1",
    });
  });

  const moveSelf = (deps: EnvironmentMcpDeps, args: object, caller = session) =>
    dispatchEnvironmentMcpTool(
      "scuttle_thread_handoff",
      { targetEnvironmentId: LAPTOP.id, ...args },
      caller,
      deps,
    );

  it("queues the calling thread's own move and its message behind the running turn", async () => {
    const { deps, calls } = makeDeps();
    const result = await moveSelf(deps, { targetCwd: "~/scuttle", message: "Finish the tests." });

    expect(calls).toEqual([
      ["move", session.threadId, { targetEnvironmentId: LAPTOP.id, targetCwd: "~/scuttle" }],
      ["message", session.threadId, "Finish the tests."],
    ]);
    expect(result).toEqual({
      state: "queued",
      threadId: session.threadId,
      to: "Laptop",
      link: `[Caller](scuttle-thread://env-laptop/${session.threadId})`,
      messageQueued: true,
    });
  });

  it("sets the message again when the same move is already queued", async () => {
    const { deps, calls } = makeDeps("unchanged");
    const result = await moveSelf(deps, { threadId: session.threadId, message: "Finish." });

    expect(calls.map(([kind]) => kind)).toEqual(["move", "message"]);
    expect(result).toMatchObject({ state: "unchanged", messageQueued: true });
  });

  it("keeps a worker on the machine its task runs on", async () => {
    const { deps, calls } = makeDeps();
    await expect(moveSelf(deps, {}, { ...session, delegationId: "del-1" })).rejects.toThrow(
      "A worker stays",
    );
    expect(calls).toEqual([]);
  });

  it("refuses a message for another thread", async () => {
    const { deps, moves } = makeDeps();
    await expect(moveSelf(deps, { threadId: "t-move", message: "Go on." })).rejects.toThrow(
      "scuttle_thread_send",
    );
    expect(moves).toEqual([]);
  });
});
