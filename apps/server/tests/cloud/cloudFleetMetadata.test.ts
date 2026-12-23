import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { CloudFleetStateService } from "../../src/cloud/CloudFleetStateService.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { readAgentById } from "../../src/services/agent/agentStore.ts";
import { insertThreadRow, readThreadById } from "../../src/services/threadStore.ts";
import { createProjectAgent, SONNET_4_5 } from "../support/appRun.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { call, runCloudApp, signIn } from "./cloudHarness.ts";
import { makeFleetCloud, pair } from "./fakeFleetCloud.ts";

const dirs = useTempDirs();
const machine = (id: string, fake: ReturnType<typeof makeFleetCloud>["fake"]) => {
  const dataDir = dirs.make("fleet-meta-");
  pair(dataDir, id);

  return { dataDir, dbPath: join(dataDir, "state.sqlite"), fake };
};

const seed = (repo: string) =>
  Effect.gen(function* () {
    const { db } = yield* SqliteDatabase;
    const { agent, project } = yield* createProjectAgent(repo, "Fleet");
    insertThreadRow(db, {
      id: ThreadId.make("standalone"),
      projectId: project.id,
      projectName: project.name,
      title: "Before",
      runtime: "local",
      branch: "main",
      cwd: repo,
      modelSelection: SONNET_4_5,
      runtimeMode: "approval-required",
      interactionMode: "default",
      status: { kind: "idle" },
      now: new Date().toISOString(),
    });
    yield* (yield* CloudFleetStateService).sync();

    return { agent, project };
  });

describe("cloud fleet metadata", () => {
  it("syncs work on an SSH host as this machine's, because Connect does not know the host", async () => {
    const cloud = makeFleetCloud();
    const host = machine("a", cloud.fake);
    const repo = makeTempGitRepo(host.dataDir, "repo", {
      origin: "https://github.com/example/metadata.git",
    });

    await runCloudApp(host, () =>
      Effect.gen(function* () {
        yield* signIn;
        const { agent } = yield* seed(repo);
        const { db } = yield* SqliteDatabase;
        db.run("UPDATE threads SET environment_id = 'ssh_1', environment_name = 'Devbox'");
        expect(readAgentById(db, agent.id)?.environment?.name).toBe("Devbox");
        yield* (yield* CloudFleetStateService).sync();

        const home = { environmentId: "a", environmentName: null };
        expect(cloud.threads.get("standalone")).toMatchObject(home);
        expect(cloud.agents.get(agent.id)).toMatchObject(home);
      }),
    );
  });

  it("patches and deletes cloud threads and agents locally with cache tombstones", async () => {
    const cloud = makeFleetCloud();
    const host = machine("a", cloud.fake);
    const repo = makeTempGitRepo(host.dataDir, "repo", {
      origin: "https://github.com/example/metadata.git",
    });
    const pinnedAt = "2026-12-06T00:00:00.000Z";

    await runCloudApp(host, (events) =>
      Effect.gen(function* () {
        yield* signIn;
        const { agent } = yield* seed(repo);
        const { db } = yield* SqliteDatabase;
        const fleet = yield* CloudFleetStateService;

        const threadUpdate = yield* call("PATCH", "/api/cloud/threads/standalone", {
          title: "After",
          pinnedAt,
          settledAt: null,
        });
        expect(threadUpdate.status).toBe(200);
        expect(threadUpdate.body).toMatchObject({ title: "After", pinnedAt, settledAt: null });
        expect(readThreadById(db, "standalone")).toMatchObject({ title: "After", pinnedAt });
        expect(events.some((event) => event.kind === "thread.upserted")).toBe(true);

        const agentUpdate = yield* call("PATCH", `/api/cloud/agents/${agent.id}`, {
          name: "Renamed",
          purpose: "Updated purpose",
          pinned: false,
          needsAttention: true,
        });
        expect(agentUpdate.status).toBe(200);
        expect(readAgentById(db, agent.id)).toMatchObject({
          name: "Renamed",
          purpose: "Updated purpose",
          pinned: false,
          needsAttention: true,
        });
        expect(events.some((event) => event.kind === "agent.upserted")).toBe(true);

        expect((yield* call("PATCH", "/api/cloud/threads/standalone", {})).status).toBe(400);
        expect(
          (yield* call("PATCH", "/api/cloud/agents/x", { name: "x", extra: true })).status,
        ).toBe(400);

        expect((yield* call("DELETE", "/api/cloud/threads/standalone")).status).toBe(204);
        expect(readThreadById(db, "standalone")).toBeNull();
        expect(events.some((event) => event.kind === "thread.deleted")).toBe(true);
        const deletedThreads = yield* fleet.listCloudThreads({ includeDeleted: true });
        expect(
          deletedThreads.threads.find((thread) => thread.id === "standalone")?.deletedAt,
        ).toBeString();

        expect((yield* call("DELETE", `/api/cloud/agents/${agent.id}`)).status).toBe(204);
        expect(readAgentById(db, agent.id)).toBeNull();
        expect(events.some((event) => event.kind === "agent.deleted")).toBe(true);
        expect(
          cloud.fake.calls.some(
            (entry) => entry.method === "DELETE" && entry.url.endsWith(`/v1/agents/${agent.id}`),
          ),
        ).toBe(true);
      }),
    );
  });

  it("reconciles metadata edits and tombstones from another machine", async () => {
    const cloud = makeFleetCloud();
    const host = machine("a", cloud.fake);
    const controller = machine("c", cloud.fake);
    const repo = makeTempGitRepo(host.dataDir, "repo", {
      origin: "https://github.com/example/reconcile.git",
    });
    let agentId = "";

    await runCloudApp(host, () =>
      Effect.gen(function* () {
        yield* signIn;
        const seeded = yield* seed(repo);
        agentId = seeded.agent.id;
      }),
    );

    await runCloudApp(controller, () =>
      Effect.gen(function* () {
        yield* signIn;
        expect(
          (yield* call("PATCH", "/api/cloud/threads/standalone", { title: "From controller" }))
            .status,
        ).toBe(200);
        expect(
          (yield* call("PATCH", `/api/cloud/agents/${agentId}`, { name: "Remote name" })).status,
        ).toBe(200);
      }),
    );

    await runCloudApp(host, (events) =>
      Effect.gen(function* () {
        yield* signIn;
        const { db } = yield* SqliteDatabase;
        yield* (yield* CloudFleetStateService).sync();
        expect(readThreadById(db, "standalone")?.title).toBe("From controller");
        expect(readAgentById(db, agentId)?.name).toBe("Remote name");
        expect(events.some((event) => event.kind === "thread.upserted")).toBe(true);
        expect(events.some((event) => event.kind === "agent.upserted")).toBe(true);
      }),
    );

    await runCloudApp(controller, () =>
      Effect.gen(function* () {
        yield* signIn;
        expect((yield* call("DELETE", "/api/cloud/threads/standalone")).status).toBe(204);
        expect((yield* call("DELETE", `/api/cloud/agents/${agentId}`)).status).toBe(204);
      }),
    );

    await runCloudApp(host, (events) =>
      Effect.gen(function* () {
        yield* signIn;
        const { db } = yield* SqliteDatabase;
        yield* (yield* CloudFleetStateService).sync();
        expect(readThreadById(db, "standalone")).toBeNull();
        expect(readAgentById(db, agentId)).toBeNull();
        expect(events.some((event) => event.kind === "thread.deleted")).toBe(true);
        expect(events.some((event) => event.kind === "agent.deleted")).toBe(true);
      }),
    );
  });
});
