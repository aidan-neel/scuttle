import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { CloudFleetStateService } from "../../src/cloud/CloudFleetStateService.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { readAgentById } from "../../src/services/agent/agentStore.ts";
import { insertThreadRow, readThreadById } from "../../src/services/threadStore.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { createProjectAgent, SONNET_4_5 } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { call, PASSWORD_USER, runCloudApp, signIn } from "./cloudHarness.ts";
import { makeFleetCloud, pair } from "./fakeFleetCloud.ts";

type FleetCloud = ReturnType<typeof makeFleetCloud>;

const dirs = useTempDirs();
const makeHost = (cloud: FleetCloud) => {
  const dataDir = dirs.make("fleet-deletions-");
  pair(dataDir, "a");

  return { dataDir, dbPath: join(dataDir, "state.sqlite"), fake: cloud.fake };
};

const sync = Effect.flatMap(CloudFleetStateService, (fleet) => fleet.sync());
const signOut = call("POST", "/api/cloud/signout");
const signInAsOther = call("POST", "/api/cloud/signin/password", {
  mode: "sign-in",
  email: PASSWORD_USER.email,
  password: "correct horse battery",
});

const THREAD_ID = ThreadId.make("standalone");

const syncAgentAndThread = (repo: string) =>
  Effect.gen(function* () {
    const { db } = yield* SqliteDatabase;
    const { agent, project } = yield* createProjectAgent(repo, "Fleet");
    insertThreadRow(db, {
      id: THREAD_ID,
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
      now: new Date().toISOString(),
    });
    yield* sync;

    return agent;
  });

const removeBoth = (agentId: Parameters<AgentService["Service"]["remove"]>[0]) =>
  Effect.gen(function* () {
    yield* (yield* AgentService).remove(agentId);
    yield* (yield* ThreadService).remove(THREAD_ID);
  });

describe("deleting synced records while signed out of Connect", () => {
  it("keeps an agent and a thread deleted at the next sign-in, and tells the account", async () => {
    const cloud = makeFleetCloud();
    const host = makeHost(cloud);
    await runCloudApp(host, () =>
      Effect.gen(function* () {
        const { db } = yield* SqliteDatabase;
        yield* signIn;
        const agent = yield* syncAgentAndThread(host.dataDir);

        yield* signOut;
        yield* removeBoth(agent.id);
        yield* signIn;
        yield* sync;

        expect(readAgentById(db, agent.id)).toBeNull();
        expect(readThreadById(db, agent.primaryThreadId)).toBeNull();
        expect(readThreadById(db, THREAD_ID)).toBeNull();
        expect(cloud.agents.get(agent.id)?.deletedAt).toBeString();
        expect(cloud.threads.get(agent.primaryThreadId)?.deletedAt).toBeString();
        expect(cloud.threads.get(THREAD_ID)?.deletedAt).toBeString();
      }),
    );
  });

  it("holds the deletion for its own account while a different one signs in between", async () => {
    const cloud = makeFleetCloud();
    const other = makeFleetCloud();
    const host = makeHost(cloud);
    await runCloudApp(host, () =>
      Effect.gen(function* () {
        const { db } = yield* SqliteDatabase;
        yield* signIn;
        const agent = yield* syncAgentAndThread(host.dataDir);
        yield* signOut;
        yield* removeBoth(agent.id);
        const kept = yield* (yield* AgentService).create({ kind: "orchestrator", name: "Kept" });

        cloud.fake.setHandler(other.handler);
        expect((yield* signInAsOther).status).toBe(200);
        yield* sync;
        expect([...other.agents.keys()]).toEqual([kept.id]);
        expect([...other.threads.keys()]).toEqual([kept.primaryThreadId]);

        yield* signOut;
        cloud.fake.setHandler(cloud.handler);
        yield* signIn;
        yield* sync;
        expect(readAgentById(db, agent.id)).toBeNull();
        expect(readThreadById(db, THREAD_ID)).toBeNull();
        expect(cloud.agents.get(agent.id)?.deletedAt).toBeString();
        expect(cloud.threads.get(THREAD_ID)?.deletedAt).toBeString();
      }),
    );
  });
});
