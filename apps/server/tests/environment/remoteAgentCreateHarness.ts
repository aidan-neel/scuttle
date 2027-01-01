import { Database } from "bun:sqlite";
import { spyOn } from "bun:test";
import * as Effect from "effect/Effect";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";
import { bId, twoServerHarness } from "./twoServerHarness.ts";

export const remoteAgentHarness = async (options: { readonly runtimeMode?: string } = {}) => {
  const probe = spyOn(claudeAdapter, "probe").mockImplementation((config) =>
    Effect.succeed({ ...initialProbingSnapshot(config), status: "ready" }),
  );
  const turn = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
    finalText: "Done.",
  }));
  const harness = await twoServerHarness();
  const run = harness.a.runtime.runPromise;
  const { db } = await run(SqliteDatabase);
  const orchestrator = await run(
    Effect.flatMap(AgentService, (agents) =>
      agents.create({ kind: "orchestrator", name: "Scuttle" }),
    ),
  );
  if (options.runtimeMode !== undefined) {
    db.query("UPDATE threads SET runtime_mode = ? WHERE id = ?").run(
      options.runtimeMode,
      orchestrator.primaryThreadId,
    );
  }
  const deps = await run(buildScuttleMcpDeps);
  const session = {
    agentId: orchestrator.id,
    threadId: orchestrator.primaryThreadId,
    projectId: orchestrator.projectId,
    agentKind: "orchestrator" as const,
    providerId: orchestrator.modelSelection.providerId,
    createdAt: 0,
    lastSeenAt: 0,
  };
  const call = (name: string, args: Record<string, unknown>) =>
    executeMcpTool(name, args, session, deps);
  const count = (table: "agents" | "threads") => {
    using remote = new Database(harness.bPath, { readonly: true });
    return {
      a: db.query<{ readonly n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n,
      b: remote.query<{ readonly n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n,
    };
  };
  const createOverRest = async (input: Record<string, unknown>) => {
    const projects = await run(ProjectService.ProjectService);
    const scratch = await run(projects.ensureScratch({ environmentId: bId }));
    const response = await fetch(`${harness.a.url}/api/agents`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: scratch.id,
        environmentId: bId,
        startOnboarding: false,
        ...input,
      }),
    });
    const body: unknown = await response.json();
    return { status: response.status, body };
  };
  const loseReply = (reply: () => Response) =>
    harness.relay.intercept((call, phase) =>
      phase === "reply" && call === "POST /api/threads/orchestrate" ? reply() : undefined,
    );
  return {
    harness,
    run,
    db,
    createOverRest,
    loseReply,
    orchestrator,
    call,
    count,
    [Symbol.asyncDispose]: async () => {
      await harness.stop();
      turn.mockRestore();
      probe.mockRestore();
    },
  };
};
