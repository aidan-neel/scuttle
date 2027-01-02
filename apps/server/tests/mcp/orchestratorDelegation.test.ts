import { AGENT_ORCHESTRATION_GUIDELINES } from "../../src/services/agent/agentOrchestration.ts";
import { Database } from "bun:sqlite";
import { describe, it, expect, spyOn } from "bun:test";
import { RemoteToolName } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import { listSessionTools } from "../../src/mcp/sessionTools.ts";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { formatThreadLink } from "../../src/services/agent/agentLinks.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";
import { bId, twoServerHarness } from "../environment/twoServerHarness.ts";
import { SONNET_4_5, createProjectAgent } from "../support/appRun.ts";
import { signedInFetch } from "../support/signedIn.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { gitSync } from "../support/gitRepo.ts";

const names = ["scuttle_agent_list", "scuttle_agent_read", "scuttle_agent_message"];
const task = { title: "Inspect", brief: "Check the project", runtime: "local", ...SONNET_4_5 };
const decodeWorker = Schema.decodeUnknownSync(
  Schema.Struct({ childThreadId: ThreadId, key: Schema.String }),
);
const setup = async () => {
  const probe = spyOn(claudeAdapter, "probe").mockImplementation((config) =>
    Effect.succeed({ ...initialProbingSnapshot(config), status: "ready", models: [] }),
  );
  const turn = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => {
    return { finalText: "Done." };
  });
  const harness = await twoServerHarness();
  const run = harness.a.runtime.runPromise;
  const profile = { kind: "orchestrator", name: "Scuttle" } as const;
  const orchestrator = await run(Effect.flatMap(AgentService, (agents) => agents.create(profile)));
  const created = await signedInFetch(harness.b)(`${harness.b.url}/api/agents`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  expect(created.ok).toBe(true);
  const deps = await run(buildScuttleMcpDeps);
  const session = {
    agentId: orchestrator.id,
    threadId: orchestrator.primaryThreadId,
    projectId: orchestrator.projectId,
    agentKind: "orchestrator" as const,
    providerId: SONNET_4_5.providerId,
    createdAt: 0,
    lastSeenAt: 0,
  };
  const call = (name: string, args: Record<string, unknown>) =>
    executeMcpTool(name, args, session, deps);
  return {
    run,
    call,
    orchestrator,
    remotePath: harness.bPath,
    relay: harness.relay,
    peer: harness.b,
    turn,
    [Symbol.asyncDispose]: async () => {
      await harness.stop();
      turn.mockRestore();
      probe.mockRestore();
    },
  };
};

describe("orchestrator tools", () => {
  const temp = useTempDirs();
  it("loads orchestration tools up front only for an orchestrator", () => {
    const tools = (session: Parameters<typeof listSessionTools>[1]) =>
      listSessionTools(SCUTTLE_MCP_TOOLS, session).map((t) => t.name);
    const lead = { agentId: "lead", agentKind: "lead" as const };
    const orchestrator = { ...lead, agentKind: "orchestrator" as const };
    for (const name of [...names, "scuttle_project_list"]) {
      expect(tools(orchestrator)).toContain(name);
      for (const session of [{}, lead, { ...orchestrator, delegationId: "worker" }])
        expect(tools(session)).not.toContain(name);
    }
  });
  it("lists linked machines up front for every agent, so a lead can pick one for its workers", () => {
    const tools = (session: Parameters<typeof listSessionTools>[1]) =>
      listSessionTools(SCUTTLE_MCP_TOOLS, session).map((t) => t.name);
    for (const agentKind of ["lead", "orchestrator"] as const)
      expect(tools({ agentId: "agent", agentKind })).toContain("scuttle_environment_links");
    expect(tools({})).not.toContain("scuttle_environment_links");
    expect(AGENT_ORCHESTRATION_GUIDELINES).toContain("This machine is only your default.");
  });
  it("delegates from scratch by project ID and cwd using the target checkout and brief", async () => {
    await using t = await setup();
    const { repo } = temp.gitRepo("orchestrator-worker-");
    gitSync(repo, "branch", "-m", "feature-target");
    const { project } = await t.run(createProjectAgent(repo, "Atlas"));
    expect(project.id).not.toBe(t.orchestrator.projectId);
    const threads = await t.run(ThreadService);
    for (const target of [{ projectId: project.id }, { cwd: repo }]) {
      const worker = decodeWorker(await t.call("scuttle_delegate_task", { ...task, ...target }));
      expect(worker.key).toMatch(/^ATLA-\d+$/);
      const detail = await t.run(threads.getDetail(worker.childThreadId));
      expect(detail.thread).toMatchObject({
        projectId: project.id,
        cwd: repo,
        branch: "feature-target",
      });
      expect(detail.turns[0]?.userMessage).toContain("on project **Atlas**");
      expect(detail.turns[0]?.userMessage).not.toContain("No project");
    }
  });
  it("lists, filters, messages and reads persistent agents", async () => {
    await using t = await setup();
    const { agent } = await t.run(createProjectAgent(temp.make("orchestrator-peer-"), "Atlas"));
    const identity = {
      agentId: agent.id,
      link: formatThreadLink(agent.name, agent.primaryThreadId),
    };
    const list = await t.call("scuttle_agent_list", {});
    expect(list).toMatchObject({
      agents: expect.arrayContaining([
        expect.objectContaining({ agentId: t.orchestrator.id, kind: "orchestrator" }),
        expect.objectContaining(identity),
      ]),
    });
    expect(await t.call("scuttle_agent_list", { projectId: agent.projectId })).toMatchObject({
      agents: [identity],
    });
    await expect(
      t.call("scuttle_agent_message", { agent: t.orchestrator.id, message: "self" }),
    ).rejects.toThrow("itself");
    expect(
      await t.call("scuttle_agent_message", {
        agent: agent.name.toUpperCase(),
        message: "Inspect",
        wait: true,
        timeoutSeconds: 3,
      }),
    ).toMatchObject({ delivered: true, delivery: "started", agent: identity, reply: "Done." });
    for (const target of [agent.id, agent.name.toUpperCase()]) {
      expect(await t.call("scuttle_agent_read", { agent: target })).toMatchObject({
        agent: identity,
        messages: [{ reply: "Done." }],
        olderMessages: 0,
      });
    }
  });
  it("routes agent tools through a linked server and links to its threads", async () => {
    await using t = await setup();
    for (const name of names) expect(Schema.is(RemoteToolName)(name)).toBe(true);
    const remote = { environmentId: bId };
    const { agents } = Schema.decodeUnknownSync(
      Schema.Struct({
        agents: Schema.Array(
          Schema.Struct({
            agentId: Schema.String,
            name: Schema.String,
            primaryThreadId: ThreadId,
            link: Schema.String,
            kind: Schema.String,
          }),
        ),
      }),
    )(await t.call("scuttle_agent_list", remote));
    const orchestrator = agents.find((a) => a.kind === "orchestrator")!;
    expect(orchestrator.agentId).not.toBe(t.orchestrator.id);
    const link = formatThreadLink(orchestrator.name, orchestrator.primaryThreadId, bId);
    expect(orchestrator.link).toBe(link);
    const target = { ...remote, agent: orchestrator.agentId };
    expect(await t.call("scuttle_agent_message", { ...target, message: "Hello" })).toMatchObject({
      delivered: true,
      agent: { link },
    });
    expect(await t.call("scuttle_agent_read", target)).toMatchObject({ agent: { link } });
    using remoteDb = new Database(t.remotePath, { readonly: true });
    expect(
      remoteDb
        .query(
          "SELECT json_extract(routing_json,'$.sender.id') AS sender,json_extract(routing_json,'$.sender.linked') AS linked FROM turns WHERE thread_id=?",
        )
        .get(orchestrator.primaryThreadId),
    ).toEqual({ sender: t.orchestrator.id, linked: 1 });
    t.relay.intercept((path, phase) =>
      phase === "request" && path.endsWith("/orchestrate")
        ? Response.json({ kind: "ok", result: { delivered: true, delivery: "queued" } })
        : undefined,
    );
    expect(
      await t.call("scuttle_agent_message", { ...target, message: "Older host" }),
    ).toMatchObject({ delivery: "queued" });
  });
  it("steers a linked captain and reads only its addressed answer", async () => {
    await using t = await setup();
    const ready = Promise.withResolvers<void>();
    const resumed = Promise.withResolvers<void>();
    t.turn.mockImplementation(async (input) => {
      input.emit({ kind: "session", providerSessionId: "linked-session" });
      if (input.prompt.includes("Answer only the sending agent"))
        return { finalText: "linked answer" };
      if (input.prompt.includes("Resume the interrupted work below")) {
        resumed.resolve();
        return { finalText: "original work done" };
      }
      ready.resolve();
      await new Promise<void>((resolve) =>
        input.signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      return { interrupted: true };
    });
    const { agents } = Schema.decodeUnknownSync(
      Schema.Struct({
        agents: Schema.Array(Schema.Struct({ agentId: Schema.String, kind: Schema.String })),
      }),
    )(await t.call("scuttle_agent_list", { environmentId: bId }));
    const agent = agents.find((a) => a.kind === "orchestrator")!.agentId;
    const started = await signedInFetch(t.peer)(t.peer.url + "/api/agents/" + agent + "/turns", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "Original work" }),
    });
    expect(started.ok).toBe(true);
    await ready.promise;
    const target = { agent, environmentId: bId };
    const result = await t.call("scuttle_agent_message", {
      ...target,
      message: "Question",
      wait: true,
      timeoutSeconds: 5,
    });
    expect(result).toMatchObject({ delivery: "steered", reply: "linked answer" });
    const { messageId } = Schema.decodeUnknownSync(Schema.Struct({ messageId: Schema.String }))(
      result,
    );
    await resumed.promise;
    expect(await t.call("scuttle_agent_read", { ...target, messageId })).toMatchObject({
      messages: [{ messageId, reply: "linked answer" }],
    });
  }, 15000);
  it("routes a remote-bound local project ID by checkout path", async () => {
    await using t = await setup();
    const { repo } = temp.gitRepo("orchestrator-remote-");
    await t.call("scuttle_project_create", {
      environmentId: bId,
      source: { kind: "folder", path: repo },
    });
    const project = await t.run(
      (await t.run(ProjectService)).create({ path: repo, environmentId: bId }),
    );
    const result = await t.call("scuttle_delegate_task", { ...task, projectId: project.id });
    const { remote } = Schema.decodeUnknownSync(
      Schema.Struct({
        remote: Schema.Struct({
          threadId: ThreadId,
          environment: Schema.Struct({ id: Schema.String }),
        }),
      }),
    )(result);
    expect(remote.environment.id).toBe(bId);
    using db = new Database(t.remotePath, { readonly: true });
    expect(db.query("SELECT cwd FROM threads WHERE id = ?").get(remote.threadId)).toEqual({
      cwd: repo,
    });
  });
});
