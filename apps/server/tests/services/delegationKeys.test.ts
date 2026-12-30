import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { AgentDelegation, AgentIssue, DelegationLink } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { issueKeyPrefix } from "../../src/services/agent/agentIssueStore.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { apiRequest, createProjectAgent, runApp } from "../support/appRun.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { makeWaitUntil } from "../support/wait.ts";

const waitUntil = makeWaitUntil(4_000);

const decodeDelegation = Schema.decodeUnknownSync(AgentDelegation);
const decodeDelegations = Schema.decodeUnknownSync(Schema.Array(AgentDelegation));
const decodeLinks = Schema.decodeUnknownSync(Schema.Array(DelegationLink));
const decodeIssue = Schema.decodeUnknownSync(AgentIssue);

const api = (method: string, path: string, body?: unknown) =>
  apiRequest(method, path, body).pipe(
    Effect.flatMap((res) => Effect.promise(() => res!.json() as Promise<unknown>)),
  );

describe("delegation keys", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());
  const scuttleRepo = () =>
    makeTempGitRepo(temp.make("scuttle-keys-"), "scuttle", { withCommit: false });

  it("derives the prefix from the first four ASCII letters or digits of a name", () => {
    expect(issueKeyPrefix("Scuttle")).toBe("SCUT");
    expect(issueKeyPrefix("Capy")).toBe("CAPY");
    expect(issueKeyPrefix("Api")).toBe("API");
    expect(issueKeyPrefix("Écho bot")).toBe("ECHO");
    expect(issueKeyPrefix("x")).toBe("TASK");
  });

  it("returns sequential keys and key links from every REST delegation endpoint and keeps the key as the child title", async () => {
    const repo = scuttleRepo();
    spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({ finalText: "Done" }));
    await runApp(() =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const { project: proj, agent } = yield* createProjectAgent(repo, "scuttle");
        expect(agent.name).toBe("Scuttle");
        const brief = { role: "medium", kind: "task", brief: "Do it", runtime: "local" };

        const first = decodeDelegation(
          yield* api("POST", `/api/agents/${agent.id}/delegations`, {
            ...brief,
            title: "Remove conversation outline rail",
          }),
        );
        const second = decodeDelegation(
          yield* api("POST", `/api/agents/${agent.id}/delegations`, {
            ...brief,
            title: "Fix sidebar",
          }),
        );
        expect(first.key).toBe("SCUT-2");
        expect(second.key).toBe("SCUT-4");
        expect(first.title).toBe("Remove conversation outline rail");
        expect(first.link).toBe(`[SCUT-2](scuttle-thread://${first.childThreadId})`);

        const standalone = yield* threads.createIdle({
          projectId: proj.id,
          title: "Standalone",
          runtime: "local",
          branch: "main",
          modelSelection: agent.modelSelection,
        });
        const fromThread = decodeDelegation(
          yield* api("POST", `/api/threads/${standalone.id}/delegations`, {
            title: "Thread worker",
            brief: "Work",
            runtime: "local",
          }),
        );
        expect(fromThread.key).toBe("SCUT-5");
        for (const worker of [first, second, fromThread]) {
          expect(readThreadById(db, worker.childThreadId)?.spawned).toBe(true);
        }
        expect(standalone.spawned).toBeUndefined();
        expect(fromThread.link).toBe(`[SCUT-5](scuttle-thread://${fromThread.childThreadId})`);

        const issue = decodeIssue(
          yield* api("POST", `/api/agents/${agent.id}/issues`, { title: "Shares the counter" }),
        );
        expect(issue.key).toBe("SCUT-6");

        const byAgent = decodeDelegations(yield* api("GET", `/api/agents/${agent.id}/delegations`));
        expect(byAgent.map((d) => d.link)).toContain(first.link!);
        const byThread = decodeDelegations(
          yield* api("GET", `/api/threads/${standalone.id}/delegations`),
        );
        expect(byThread[0]?.link).toBe(fromThread.link!);
        const byId = decodeDelegation(yield* api("GET", `/api/delegations/${second.id}`));
        expect(byId.key).toBe("SCUT-4");
        expect(byId.link).toBe(second.link!);

        yield* Effect.promise(() =>
          waitUntil(() =>
            [first, second, fromThread].every(
              (d) => readDelegationByDelegationId(db, d.id)?.status === "completed",
            ),
          ),
        );
        const links = decodeLinks(yield* api("GET", "/api/delegations"));
        expect(links.map((l) => [l.key, l.status])).toEqual(
          expect.arrayContaining([
            ["SCUT-2", "completed"],
            ["SCUT-4", "completed"],
            ["SCUT-5", "completed"],
          ]),
        );
        expect(readThreadById(db, first.childThreadId)?.title).toBe("SCUT-2");
        expect(readThreadById(db, first.childThreadId)?.worker).toEqual({
          parentThreadId: agent.primaryThreadId,
          title: first.title,
        });

        const workspace = yield* threads.list();
        const child = workspace.find((thread) => thread.id === fromThread.childThreadId);
        expect(child?.worker).toEqual({ parentThreadId: standalone.id, title: "Thread worker" });
        expect(standalone.worker).toBeUndefined();
      }),
    );
  });

  it("keys a differently named agent's delegations with the project prefix shared by its issues", async () => {
    const repo = scuttleRepo();
    spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({ finalText: "Done" }));
    await runApp(() =>
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const { project: proj, agent: seeded } = yield* createProjectAgent(repo, "scuttle");
        const agent = yield* agents.create({
          projectId: proj.id,
          name: "Dogfood Opus",
          modelSelection: seeded.modelSelection,
          startOnboarding: false,
        });
        const issue = decodeIssue(
          yield* api("POST", `/api/agents/${agent.id}/issues`, { title: "Filed first" }),
        );
        const delegated = decodeDelegation(
          yield* api("POST", `/api/agents/${agent.id}/delegations`, {
            role: "medium",
            kind: "task",
            brief: "Do it",
            runtime: "local",
            title: "Worker",
          }),
        );
        expect(issue.key).toBe("SCUT-1");
        expect(delegated.key).toBe("SCUT-3");
      }),
    );
  });
});
