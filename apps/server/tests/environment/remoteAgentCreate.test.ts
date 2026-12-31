import { Database } from "bun:sqlite";
import { describe, expect, it, spyOn } from "bun:test";
import { Agent, EnvironmentId, type RemoteCaller } from "@scuttle/contracts";
import { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { formatThreadLink } from "../../src/services/agent/agentLinks.ts";
import { RemoteEnvironmentClient } from "../../src/services/environment/remote/RemoteEnvironmentClient.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { aId, bId, twoServerHarness } from "./twoServerHarness.ts";

const profile = {
  name: "Release editor",
  purpose: "Draft release notes for maintainers.",
  instructionsMd: "Group merged changes by user impact. Cite each PR. Never publish.",
};

const decodeCreated = Schema.decodeUnknownSync(
  Schema.Struct({
    agentId: AgentId,
    name: Schema.String,
    primaryThreadId: ThreadId,
    projectId: Schema.String,
    environmentId: Schema.optionalKey(EnvironmentId),
    link: Schema.String,
  }),
);

const setup = async (options: { readonly runtimeMode?: string } = {}) => {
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
  return {
    harness,
    run,
    db,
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

describe("remote agent creation", () => {
  it("creates the agent on the linked machine and messages it there", async () => {
    await using t = await setup({ runtimeMode: "approval-required" });
    const before = t.count("agents");
    const created = decodeCreated(
      await t.call("scuttle_agent_create", { ...profile, environmentId: bId, scratch: true }),
    );
    expect(created.environmentId).toBe(bId);
    expect(created.link).toBe(formatThreadLink(created.name, created.primaryThreadId, bId));
    expect(created.projectId).not.toBe(t.orchestrator.projectId);

    expect(t.db.query("SELECT 1 FROM agents WHERE id = ?").get(created.agentId)).toBeNull();
    expect(t.count("agents")).toEqual({ a: before.a, b: before.b + 1 });
    expect(
      t.db.query("SELECT COUNT(*) AS n FROM threads WHERE environment_id IS NOT NULL").get(),
    ).toEqual({ n: 0 });

    using remote = new Database(t.harness.bPath, { readonly: true });
    expect(
      remote
        .query<{ readonly runtime_mode: string }, [string]>(
          "SELECT runtime_mode FROM threads WHERE id = ?",
        )
        .get(created.primaryThreadId),
    ).toEqual({ runtime_mode: "approval-required" });
    expect(remote.query("SELECT 1 FROM agents WHERE id = ?").get(created.agentId)).not.toBeNull();

    expect(
      await t.call("scuttle_agent_message", {
        environmentId: bId,
        agent: created.agentId,
        message: "Draft the notes",
        wait: true,
        timeoutSeconds: 5,
      }),
    ).toMatchObject({
      delivered: true,
      agent: { agentId: created.agentId, link: created.link },
      reply: "Done.",
    });
    expect(await t.call("scuttle_agent_list", { environmentId: bId })).toMatchObject({
      agents: expect.arrayContaining([
        expect.objectContaining({ agentId: created.agentId, link: created.link }),
      ]),
    });
    expect(
      await t.call("scuttle_agent_read", { environmentId: bId, agent: created.agentId }),
    ).toMatchObject({ agent: { agentId: created.agentId, link: created.link } });
  }, 20_000);

  it("keeps local creation unchanged, including for this machine's id", async () => {
    await using t = await setup({ runtimeMode: "approval-required" });
    const local = decodeCreated(
      await t.call("scuttle_agent_create", { ...profile, name: "Local editor", scratch: true }),
    );
    expect(local.environmentId).toBeUndefined();
    expect(local.link).toBe(formatThreadLink(local.name, local.primaryThreadId));
    expect(t.db.query("SELECT 1 FROM agents WHERE id = ?").get(local.agentId)).not.toBeNull();
    expect(
      t.db
        .query<{ readonly runtime_mode: string }, [string]>(
          "SELECT runtime_mode FROM threads WHERE id = ?",
        )
        .get(local.primaryThreadId),
    ).toEqual({ runtime_mode: "approval-required" });

    const self = decodeCreated(
      await t.call("scuttle_agent_create", {
        ...profile,
        name: "Self editor",
        environmentId: aId,
        scratch: true,
      }),
    );
    expect(self.environmentId).toBeUndefined();
    expect(t.db.query("SELECT 1 FROM agents WHERE id = ?").get(self.agentId)).not.toBeNull();
  }, 20_000);

  it("forwards REST creation for a linked machine and saves no local agent or thread", async () => {
    await using t = await setup();
    const projects = await t.run(ProjectService.ProjectService);
    const scratch = await t.run(projects.ensureScratch({ environmentId: bId }));
    const before = t.count("agents");
    const response = await fetch(`${t.harness.a.url}/api/agents`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: scratch.id,
        environmentId: bId,
        name: "Web remote editor",
        purpose: "Edit releases.",
        startOnboarding: false,
      }),
    });
    const body: unknown = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(201);
    const agent = Schema.decodeUnknownSync(Agent)(body);
    expect(agent.environment).toEqual({ id: bId, name: "env_b" });
    expect(t.db.query("SELECT 1 FROM agents WHERE id = ?").get(agent.id)).toBeNull();
    expect(t.db.query("SELECT 1 FROM threads WHERE id = ?").get(agent.primaryThreadId)).toBeNull();
    expect(t.count("agents")).toEqual({ a: before.a, b: before.b + 1 });

    using remote = new Database(t.harness.bPath, { readonly: true });
    expect(remote.query("SELECT 1 FROM agents WHERE id = ?").get(agent.id)).not.toBeNull();
    expect(
      remote
        .query<{ readonly is_scratch: number }, [string]>(
          "SELECT is_scratch FROM projects WHERE id = ?",
        )
        .get(agent.projectId),
    ).toEqual({ is_scratch: 1 });
  }, 20_000);

  it("validates the project, model and provider on the target machine", async () => {
    await using t = await setup();
    const before = t.count("agents");
    await expect(
      t.call("scuttle_agent_create", {
        ...profile,
        environmentId: bId,
        projectId: "missing-project",
      }),
    ).rejects.toThrow(/Project "missing-project" was not found/);
    await expect(
      t.call("scuttle_agent_create", {
        ...profile,
        environmentId: bId,
        scratch: true,
        modelSelection: {
          providerId: "claude",
          providerKind: "claude",
          model: "missing-model",
        },
      }),
    ).rejects.toThrow(/enabled provider, model and supported effort/);
    expect(t.count("agents")).toEqual(before);
  }, 20_000);

  it("creates nothing when the target is offline, unlinked or too old", async () => {
    await using t = await setup();
    const before = t.count("agents");
    t.harness.relay.setOffline(true);
    await expect(
      t.call("scuttle_agent_create", { ...profile, environmentId: bId, scratch: true }),
    ).rejects.toThrow(/offline/);
    t.harness.relay.setOffline(false);
    expect(t.count("agents")).toEqual(before);

    await expect(
      t.call("scuttle_agent_create", {
        ...profile,
        environmentId: "env_missing",
        scratch: true,
      }),
    ).rejects.toThrow(/not linked/);
    expect(t.count("agents")).toEqual(before);

    t.harness.relay.intercept((call, phase) =>
      phase === "reply" && call.startsWith("GET /api/capabilities")
        ? Response.json({
            protocolVersion: 1,
            serverVersion: "0.7.2-test-b",
            environment: { id: bId, name: "B" },
            features: ["delegate"],
            roles: [],
            roleModels: {},
            providers: [],
          })
        : undefined,
    );
    await expect(
      t.call("scuttle_agent_create", { ...profile, environmentId: bId, scratch: true }),
    ).rejects.toThrow(/Update Scuttle on env_b to create agents on it/);
    t.harness.relay.intercept(() => undefined);
    expect(t.count("agents")).toEqual(before);
    expect(
      t.db.query("SELECT COUNT(*) AS n FROM threads WHERE environment_id IS NOT NULL").get(),
    ).toEqual({ n: 0 });
  }, 20_000);

  it("does not duplicate after a lost reply and replays the same request id", async () => {
    await using t = await setup();
    let dropped = false;
    t.harness.relay.intercept((call, phase) => {
      if (phase === "reply" && call === "POST /api/threads/orchestrate" && !dropped) {
        dropped = true;
        return new Response(null, { status: 504 });
      }
      return undefined;
    });
    await expect(
      t.call("scuttle_agent_create", {
        ...profile,
        name: "Timeout editor",
        environmentId: bId,
        scratch: true,
      }),
    ).rejects.toThrow(/not confirmed/);
    t.harness.relay.intercept(() => undefined);
    expect(t.db.query("SELECT 1 FROM agents WHERE name = 'Timeout editor'").get()).toBeNull();
    using remote = new Database(t.harness.bPath, { readonly: true });
    expect(
      remote
        .query<{ readonly n: number }, []>(
          "SELECT COUNT(*) AS n FROM agents WHERE name = 'Timeout editor'",
        )
        .get(),
    ).toEqual({ n: 1 });

    const client = await t.run(RemoteEnvironmentClient);
    const caller: RemoteCaller = {
      environment: { id: aId, name: "A" },
      threadId: ThreadId.make("parent"),
      title: "Parent",
      providerKind: "claude",
      runtimeMode: "full-access",
      depth: 0,
    };
    const args = {
      requestId: "agent-create-request",
      origin: "agent" as const,
      ...profile,
      name: "Idempotent editor",
      project: { kind: "scratch" as const },
      modelSelection: t.orchestrator.modelSelection,
    };
    const first = await t.run(
      client.orchestrate(
        bId,
        { caller, tool: "scuttle_agent_create", args },
        {
          idempotent: true,
          requestId: args.requestId,
        },
      ),
    );
    const second = await t.run(
      client.orchestrate(
        bId,
        { caller, tool: "scuttle_agent_create", args },
        {
          idempotent: true,
          requestId: args.requestId,
        },
      ),
    );
    expect(first).toEqual(second);
    expect(
      remote
        .query<{ readonly n: number }, []>(
          "SELECT COUNT(*) AS n FROM agents WHERE name = 'Idempotent editor'",
        )
        .get(),
    ).toEqual({ n: 1 });
  }, 20_000);

  it("refuses to save an idle thread bound to a linked machine", async () => {
    await using t = await setup();
    const projects = await t.run(ProjectService.ProjectService);
    const remoteProject = await t.run(
      projects.create({ path: "/home/ada/repo", environmentId: bId }),
    );
    const threads = await t.run(ThreadService.ThreadService);
    const error = await t
      .run(
        threads.createIdle({
          projectId: remoteProject.id,
          title: "Remote idle",
          runtime: "local",
          branch: "main",
          modelSelection: t.orchestrator.modelSelection,
        }),
      )
      .then(
        () => null,
        (cause: unknown) => cause,
      );
    expect(error).not.toBeNull();
    expect(error instanceof Error ? error.message : "").toContain("can't start turns on env_b");
    expect(t.db.query("SELECT 1 FROM threads WHERE title = 'Remote idle'").get()).toBeNull();
  }, 20_000);
});
