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

const makeDeps = () => {
  const harness = makeOrchestrationHarness();
  const thread = harness.addThread("t-move", { title: "Port the parser" });
  const moves: Array<[string, MoveEnvironmentInput]> = [];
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
  };
  return { deps, moves };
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

  it("refuses to hand off the calling thread mid-turn", async () => {
    const { deps, moves } = makeDeps();
    await expect(
      dispatchEnvironmentMcpTool(
        "scuttle_thread_handoff",
        { threadId: session.threadId, targetEnvironmentId: null },
        session,
        deps,
      ),
    ).rejects.toThrow("cannot hand itself off");
    expect(moves).toEqual([]);
  });
});
