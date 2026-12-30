import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { EnvironmentId } from "@scuttle/contracts";
import { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { CloudFleetStateService } from "../../src/cloud/CloudFleetStateService.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import {
  readGlobalAgentContext,
  writeGlobalAgentContext,
} from "../../src/services/agent/globalAgentContextStore.ts";
import { readAgentById } from "../../src/services/agent/agentStore.ts";
import { insertEnvironmentHandoff } from "../../src/services/environment/environmentHandoffStore.ts";
import {
  insertThreadRow,
  insertTurnRow,
  readThreadById,
  updateTurnOutcomeRow,
} from "../../src/services/threadStore.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { createProjectAgent, SONNET_4_5 } from "../support/appRun.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";
import {
  call,
  completedTurn,
  makeFakeCloud,
  rawCall,
  runCloudApp,
  signIn,
} from "./cloudHarness.ts";
import { makeFleetCloud, pair } from "./fakeFleetCloud.ts";

const dirs = useTempDirs();
const machine = (id: string, fake: ReturnType<typeof makeFakeCloud>) => {
  const dataDir = dirs.make("fleet-");
  pair(dataDir, id);

  return { dataDir, dbPath: join(dataDir, "state.sqlite"), fake };
};

const seed = (repo: string) =>
  Effect.gen(function* () {
    const { db } = yield* SqliteDatabase;
    const service = yield* AgentService;
    const { agent, project } = yield* createProjectAgent(repo, "Fleet");
    yield* service.create({ kind: "orchestrator", name: "Scuttle" });
    yield* service.update(agent.id, {
      instructionsMd: "Run tests",
      useGlobalContext: true,
      pinned: true,
      modelStack: { high: SONNET_4_5 },
    });
    yield* service.createMemory(agent.id, {
      category: "fact",
      title: "Runtime",
      content: "Use Bun",
      pinned: true,
    });
    yield* service.createIssue(agent.id, { title: "Ship it", priority: "high" });
    yield* service.writeScratchpad(agent.id, { content: "Next step" });
    writeGlobalAgentContext(db, { content: "Shared notes" });

    const now = new Date().toISOString();
    const threadId = ThreadId.make("standalone");
    const createThread = (id: ThreadId, spawned = false) =>
      insertThreadRow(db, {
        id,
        spawned,
        projectId: project.id,
        projectName: project.name,
        title: "Standalone",
        runtime: "local",
        branch: "main",
        cwd: repo,
        modelSelection: SONNET_4_5,
        runtimeMode: "approval-required",
        interactionMode: "default",
        status: { kind: "idle" },
        now,
      });
    createThread(threadId);
    createThread(ThreadId.make("worker"));
    createThread(ThreadId.make("stand-in"), true);
    db.query(`INSERT INTO agent_delegations
       (id,parent_thread_id,child_thread_id,role,kind,title,brief,model_selection_json,status,created_at)
       VALUES ('job',?,'worker','worker','task','Transient','Work','{}','completed',?)`).run(
      threadId,
      now,
    );

    for (const id of [agent.primaryThreadId, threadId]) {
      const turn = {
        ...completedTurn("turn-" + id),
        threadId: id,
        userMessage: "hello data:image/png;base64,AAAA",
      };
      insertTurnRow(db, 1, turn);
      updateTurnOutcomeRow(db, id, 0, turn);
      insertEnvironmentHandoff(db, {
        threadId: id,
        afterTurnId: turn.id,
        from: null,
        to: null,
        fromCwd: repo,
        toCwd: repo,
        summary: "Moved",
        createdAt: now,
      });
    }
    insertTurnRow(db, 2, { ...completedTurn("running"), threadId });

    expect((yield* call("POST", "/api/cloud/fleet/sync")).status).toBe(204);
  });

describe("cloud fleet", () => {
  it("moves an offline agent and standalone thread, restores their history and fences the previous host", async () => {
    const cloud = makeFleetCloud();
    const a = machine("a", cloud.fake);
    const b = machine("b", cloud.fake);
    const origin = "https://github.com/example/fleet.git";
    const repo = makeTempGitRepo(a.dataDir, "source", { origin });
    const clone = makeTempGitRepo(b.dataDir, "clone", { origin });
    await runCloudApp(a, () =>
      Effect.gen(function* () {
        yield* signIn;
        yield* seed(repo);
      }),
    );

    expect(cloud.agents.size).toBe(2);
    expect([...cloud.agents.values()].filter((entry) => entry.isDefault)).toHaveLength(1);
    const agent = [...cloud.agents.values()].find((entry) => entry.name === "Fleet");
    if (!agent) throw new Error("Agent did not sync");
    expect(agent).toMatchObject({
      environmentId: "a",
      bindingVersion: 1,
      useGlobalContext: true,
      cloudProjectId: "github:example/fleet",
      pinned: true,
      modelStack: { high: SONNET_4_5 },
      scratchpad: { content: "Next step" },
    });
    expect(agent.memories[0]?.content).toBe("Use Bun");
    expect(agent.issues[0]?.title).toBe("Ship it");
    expect(cloud.threads.size).toBe(3);
    expect(cloud.turns.size).toBe(2);
    expect(cloud.turns.get("turn-standalone")?.userMessage).toBe("hello [image]");
    expect(cloud.context().content).toBe("Shared notes");

    await runCloudApp(b, (events) =>
      Effect.gen(function* () {
        yield* signIn;
        const { db } = yield* SqliteDatabase;
        const fleet = yield* CloudFleetStateService;
        yield* fleet.sync();
        expect(readAgentById(db, agent.id)).toBeNull();
        expect(readThreadById(db, "standalone")).toBeNull();
        expect(readGlobalAgentContext(db)).toEqual(cloud.context());
        expect(events.some((e) => e.kind === "globalAgentContext.updated")).toBe(true);

        yield* (yield* ProjectService).create({ path: clone });
        const moved = yield* fleet.swapAgentEnvironment(agent.id, {
          targetEnvironmentId: null,
          expectedBindingVersion: 1,
        });
        expect(moved).toMatchObject({ environmentId: "b", bindingVersion: 2 });
        const service = yield* AgentService;
        const detail = yield* service.getDetail(AgentId.make(agent.id));
        expect(detail.agent).toMatchObject({
          instructionsMd: "Run tests",
          useGlobalContext: true,
          projectPath: clone,
        });
        expect(detail.agent.environment).toBeUndefined();
        expect((yield* service.readScratchpad(detail.agent.id)).content).toBe("Next step");
        expect(detail.memories[0]?.content).toBe("Use Bun");
        expect(detail.issues[0]?.priority).toBe("high");
        expect(detail.primaryThread.turns[0]?.assistantMessage).toBe("world");
        expect(detail.primaryThread.thread.activeSummary).toContain("world");
        expect(detail.primaryThread.thread.status.kind).toBe("idle");
        expect(detail.primaryThread.environmentHandoffs?.[0]?.summary).toBe("Moved");

        const swapped = yield* call("POST", "/api/cloud/threads/standalone/environment", {
          targetEnvironmentId: "b",
          expectedBindingVersion: 1,
        });
        expect(swapped.body).toMatchObject({ bindingVersion: 2, environmentId: "b" });
        const thread = yield* (yield* ThreadService).getDetail(ThreadId.make("standalone"));
        expect(thread.turns).toHaveLength(1);
        expect(thread.thread.activeSummary).toContain("hello");
        expect((yield* call("GET", "/api/cloud/threads/standalone")).status).toBe(200);
        expect(
          (yield* call("POST", "/api/cloud/threads/standalone/environment", {
            targetEnvironmentId: "a",
            expectedBindingVersion: 1,
          })).status,
        ).toBe(409);
        yield* service.update(detail.agent.id, { instructionsMd: "On B" });
        yield* fleet.sync();
      }),
    );

    await runCloudApp(a, () =>
      Effect.gen(function* () {
        const { db } = yield* SqliteDatabase;
        const fleet = yield* CloudFleetStateService;
        yield* fleet.sync();
        expect(readAgentById(db, agent.id)?.environment?.id).toBe(EnvironmentId.make("b"));
        expect(readThreadById(db, "standalone")?.environment?.id).toBe(EnvironmentId.make("b"));
        yield* fleet.sync();
        expect(cloud.agents.get(agent.id)).toMatchObject({
          environmentId: "b",
          bindingVersion: 2,
          instructionsMd: "On B",
        });
        expect(cloud.threads.get("standalone")?.environmentId).toBe("b");
      }),
    );
  });

  it("asks online peers to sync before and after an atomic swap and imports on the target's next sync", async () => {
    const cloud = makeFleetCloud();
    const a = machine("a", cloud.fake);
    const b = machine("b", cloud.fake);
    const controller = machine("c", cloud.fake);
    cloud.online.add("a");
    cloud.online.add("b");
    await runCloudApp(a, () =>
      Effect.gen(function* () {
        yield* signIn;
        yield* seed(a.dataDir);
      }),
    );

    const agent = [...cloud.agents.values()].find((entry) => entry.name === "Fleet");
    if (!agent) throw new Error("Agent did not sync");
    await runCloudApp(controller, () =>
      Effect.gen(function* () {
        yield* signIn;
        const response = yield* call("POST", `/api/cloud/agents/${agent.id}/environment`, {
          targetEnvironmentId: "b",
        });
        expect(response.status).toBe(200);
        const posts = cloud.fake.calls.filter(
          (c) =>
            c.method === "POST" &&
            (c.url.endsWith("/environment") || c.url.endsWith("/api/cloud/fleet/sync")),
        );
        expect(posts.map((c) => new URL(c.url).pathname)).toEqual([
          "/v1/environments/a/proxy/api/cloud/fleet/sync",
          `/v1/agents/${agent.id}/environment`,
          "/v1/environments/b/proxy/api/cloud/fleet/sync",
        ]);
        expect(yield* (yield* ProjectService).list()).toHaveLength(0);
      }),
    );

    await runCloudApp(b, () =>
      Effect.gen(function* () {
        yield* signIn;
        const fleet = yield* CloudFleetStateService;
        yield* fleet.sync();
        const { db } = yield* SqliteDatabase;
        expect(readAgentById(db, agent.id)?.instructionsMd).toBe("Run tests");
        expect(readThreadById(db, agent.primaryThreadId)?.activeSummary).toContain("world");
        expect((yield* (yield* ProjectService).list())[0]?.isScratch).toBe(true);
      }),
    );
  });

  it("debounces a burst of settled turns and reconciles again on startup", async () => {
    const { fake } = makeFleetCloud();
    const host = machine("host", fake);
    const syncs = () => fake.calls.filter((c) => c.url.endsWith("/v1/threads/sync")).length;
    await runCloudApp(host, () => signIn.pipe(Effect.asVoid));
    await runCloudApp({ ...host, autoSyncFleet: true }, (_, publish) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => waitUntil(() => syncs() === 1, 1500));
        for (let i = 0; i < 5; i++)
          yield* publish({ kind: "turn.upserted", turn: completedTurn("turn-" + i) });

        expect(syncs()).toBe(1);
        yield* Effect.promise(() => waitUntil(() => syncs() === 2, 3500));
      }),
    );
  });

  it("restores offline lists from SQLite after restart without creating projects", async () => {
    const { fake } = makeFleetCloud();
    const a = machine("a", fake);
    const b = machine("b", fake);
    await runCloudApp(a, () =>
      Effect.gen(function* () {
        yield* signIn;
        yield* seed(a.dataDir);
      }),
    );
    await runCloudApp(b, () =>
      Effect.gen(function* () {
        yield* signIn;
        expect((yield* call("GET", "/api/cloud/agents")).status).toBe(200);
        expect((yield* call("GET", "/api/cloud/threads")).status).toBe(200);
      }),
    );

    fake.setHandler(() => {
      throw new Error("offline");
    });
    await runCloudApp(b, () =>
      Effect.gen(function* () {
        const fleet = yield* CloudFleetStateService;
        expect((yield* fleet.listCloudAgents()).agents).toHaveLength(2);
        expect(
          (yield* fleet.listCloudThreads({ environmentId: "a", limit: 1 })).threads,
        ).toHaveLength(1);
        expect((yield* fleet.listCloudThreads({ environmentId: "b" })).threads).toHaveLength(0);
        expect(yield* (yield* ProjectService).list()).toHaveLength(0);
      }),
    );
  });

  it("keeps pending deletions across a list refresh before the next sync", async () => {
    const cloud = makeFleetCloud();
    const host = machine("a", cloud.fake);
    await runCloudApp(host, () =>
      Effect.gen(function* () {
        yield* signIn;
        yield* seed(host.dataDir);
        const service = yield* AgentService;
        const fleet = yield* CloudFleetStateService;
        const agent = (yield* service.list()).find((entry) => entry.kind === "lead");
        if (!agent) throw new Error("Missing seeded agent");
        const [memory] = yield* service.listMemories(agent.id);
        if (!memory) throw new Error("Missing synced memory");
        yield* service.deleteMemory(agent.id, memory.id);
        yield* fleet.listCloudAgents();
        yield* fleet.sync();
        expect(cloud.agents.get(agent.id)?.memories[0]?.deletedAt).toBeString();

        yield* service.remove(agent.id);
        yield* fleet.listCloudAgents();
        yield* fleet.listCloudThreads();
        yield* fleet.sync();
        expect(cloud.agents.get(agent.id)?.deletedAt).toBeString();
        expect(cloud.threads.get(agent.primaryThreadId)?.deletedAt).toBeString();
      }),
    );
  });

  it("keeps a deleted orchestrator deleted after later syncs and restarts", async () => {
    const cloud = makeFleetCloud();
    const host = machine("a", cloud.fake);
    const controller = machine("b", cloud.fake);
    const orchestrators = Effect.flatMap(AgentService, (agents) => agents.list()).pipe(
      Effect.map((agents) => agents.filter((agent) => agent.kind === "orchestrator")),
    );
    const syncFleet = Effect.flatMap(CloudFleetStateService, (fleet) => fleet.sync());
    const ids = { first: "", second: "" };
    await runCloudApp(host, () =>
      Effect.gen(function* () {
        yield* signIn;
        const agents = yield* AgentService;
        const first = yield* agents.create({ kind: "orchestrator", name: "Scuttle" });
        const second = yield* agents.create({ kind: "orchestrator", name: "Harbor" });
        yield* syncFleet;
        expect(cloud.agents.get(first.id)).toMatchObject({ isDefault: true });

        yield* agents.remove(first.id);
        yield* syncFleet;
        ids.first = first.id;
        ids.second = second.id;
      }),
    );
    expect(cloud.agents.get(ids.first)?.deletedAt).toBeString();

    await runCloudApp(controller, () =>
      Effect.gen(function* () {
        yield* signIn;
        const fleet = yield* CloudFleetStateService;
        yield* fleet.sync();
        const move = yield* call("POST", `/api/cloud/agents/${ids.second}/environment`, {
          targetEnvironmentId: "b",
        });
        expect(move.status).toBe(409);
        expect(cloud.agents.get(ids.second)?.environmentId).toBe("a");
        yield* fleet.deleteCloudAgent(ids.second);
        expect(yield* orchestrators).toEqual([]);
      }),
    );

    await runCloudApp(host, () =>
      Effect.gen(function* () {
        yield* syncFleet;
        yield* syncFleet;
        expect(yield* orchestrators).toEqual([]);
      }),
    );
    await runCloudApp(host, () =>
      Effect.gen(function* () {
        expect(yield* orchestrators).toEqual([]);
      }),
    );
  });

  it("keeps the session on unsupported Connect versions and rejects untrusted or invalid input", async () => {
    const fake = makeFakeCloud();
    await runCloudApp(machine("a", fake), () =>
      Effect.gen(function* () {
        yield* signIn;
        const fleet = yield* CloudFleetStateService;
        yield* fleet.sync();
        expect((yield* fleet.listCloudAgents()).agents).toEqual([]);
        expect((yield* fleet.listCloudThreads()).threads).toEqual([]);
        expect((yield* call("GET", "/api/cloud/threads?limit=0")).status).toBe(400);
        expect(
          (yield* call("POST", "/api/cloud/agents/x/environment", {
            targetEnvironmentId: null,
            extra: true,
          })).status,
        ).toBe(400);
        expect(
          (yield* rawCall("POST", "/api/cloud/fleet/sync", {
            headers: { origin: "https://foreign.test" },
          })).status,
        ).toBe(403);
        yield* call("PUT", "/api/cloud/sync", { enabled: false });
        expect((yield* call("POST", "/api/cloud/fleet/sync")).status).toBe(204);
        expect((yield* call("POST", "/api/cloud/signout")).status).toBe(204);
        expect((yield* call("POST", "/api/cloud/fleet/sync")).status).toBe(401);
      }),
    );
  });
});
