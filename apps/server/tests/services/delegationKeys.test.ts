import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AgentDelegation, AgentIssue, DelegationLink } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { issueKeyPrefix } from "../../src/services/agent/agentIssueStore.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";

const decodeDelegation = Schema.decodeUnknownSync(AgentDelegation);
const decodeDelegations = Schema.decodeUnknownSync(Schema.Array(AgentDelegation));
const decodeLinks = Schema.decodeUnknownSync(Schema.Array(DelegationLink));
const decodeIssue = Schema.decodeUnknownSync(AgentIssue);

const makeRepo = (name: string) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-keys-"));
  const repo = NodePath.join(root, name);
  NodeFS.mkdirSync(repo, { recursive: true });
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: repo });
  return { root, repo };
};

const waitUntil = async (fn: () => boolean, ms = 4_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (fn()) return;
  throw new Error("Timed out waiting for condition.");
};

const api = (method: string, path: string, body?: unknown) => {
  const url = `http://127.0.0.1${path}`;
  return handleApiRequest(
    new Request(url, {
      method,
      ...(body !== undefined
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    }),
    new URL(url),
  ).pipe(Effect.flatMap((res) => Effect.promise(() => res!.json() as Promise<unknown>)));
};

describe("delegation keys", () => {
  const tempRoots: string[] = [];
  afterEach(() => {
    while (tempRoots.length > 0) NodeFS.rmSync(tempRoots.pop()!, { recursive: true, force: true });
  });

  it("derives the prefix from the first four ASCII letters or digits of a name", () => {
    expect(issueKeyPrefix("Scuttle")).toBe("SCUT");
    expect(issueKeyPrefix("Capy")).toBe("CAPY");
    expect(issueKeyPrefix("Api")).toBe("API");
    expect(issueKeyPrefix("Écho bot")).toBe("ECHO");
    expect(issueKeyPrefix("x")).toBe("TASK");
  });

  it("returns sequential keys and key links from every REST delegation endpoint and keeps the key as the child title", async () => {
    const { root, repo } = makeRepo("scuttle");
    tempRoots.push(root);
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
      finalText: "Done",
    }));
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          const proj = yield* projects.create({ path: repo, name: "scuttle" });
          const agent = (yield* agents.list()).find((a) => a.projectId === proj.id)!;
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
          expect(first.key).toBe("SCUT-1");
          expect(second.key).toBe("SCUT-2");
          expect(first.title).toBe("Remove conversation outline rail");
          expect(first.link).toBe(`[SCUT-1](scuttle-thread://${first.childThreadId})`);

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
          expect(fromThread.key).toBe("SCUT-3");
          expect(fromThread.link).toBe(`[SCUT-3](scuttle-thread://${fromThread.childThreadId})`);

          const issue = decodeIssue(
            yield* api("POST", `/api/agents/${agent.id}/issues`, { title: "Shares the counter" }),
          );
          expect(issue.key).toBe("SCUT-4");

          const byAgent = decodeDelegations(
            yield* api("GET", `/api/agents/${agent.id}/delegations`),
          );
          expect(byAgent.map((d) => d.link)).toContain(first.link!);
          const byThread = decodeDelegations(
            yield* api("GET", `/api/threads/${standalone.id}/delegations`),
          );
          expect(byThread[0]?.link).toBe(fromThread.link!);
          const byId = decodeDelegation(yield* api("GET", `/api/delegations/${second.id}`));
          expect(byId.key).toBe("SCUT-2");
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
              ["SCUT-1", "completed"],
              ["SCUT-2", "completed"],
              ["SCUT-3", "completed"],
            ]),
          );
          expect(readThreadById(db, first.childThreadId)?.title).toBe("SCUT-1");
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });

  it("keys a differently named agent's delegations with the project prefix shared by its issues", async () => {
    const { root, repo } = makeRepo("scuttle");
    tempRoots.push(root);
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
      finalText: "Done",
    }));
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const proj = yield* projects.create({ path: repo, name: "scuttle" });
          const seeded = (yield* agents.list()).find((a) => a.projectId === proj.id)!;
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
          expect(delegated.key).toBe("SCUT-2");
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });
});
