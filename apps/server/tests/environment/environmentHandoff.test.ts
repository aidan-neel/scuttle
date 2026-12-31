import { afterEach, describe, expect, it, spyOn } from "bun:test";
import {
  type Agent,
  EnvironmentId,
  type LinkedEnvironment,
  type Project,
  type ServerPushEvent,
  type Thread,
  type ThreadDetail,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import {
  type CloudHandler,
  call,
  json,
  makeFakeCloud,
  runCloudApp,
  signIn,
  standardHandler,
} from "../cloud/cloudHarness.ts";
import { withLinkedPeer } from "../cloud/linkedPeer.ts";
import { type AppServices, awaitTurn, SONNET_4_5 } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();

const WORKSTATION: LinkedEnvironment = {
  id: EnvironmentId.make("env-ws"),
  name: "workstation",
  hostname: "ws.local",
  os: "linux",
  arch: "x64",
  scuttleVersion: "1.0.0",
  status: "online",
  localServer: "up",
  lastSeenAt: "2026-12-07T00:00:00Z",
  createdAt: "2026-12-01T00:00:00Z",
};

const withEnvironments: CloudHandler = (entry) =>
  new URL(entry.url).pathname === "/v1/environments"
    ? json({ environments: [WORKSTATION] })
    : standardHandler(entry);

const runLinked = (
  body: (events: ServerPushEvent[]) => Effect.Effect<void, unknown, AppServices>,
): Promise<void> =>
  runCloudApp(
    {
      dataDir: dirs.make("scuttle-env-"),
      fake: makeFakeCloud(withLinkedPeer(WORKSTATION, withEnvironments)),
    },
    (events) =>
      Effect.gen(function* () {
        yield* signIn;
        yield* body(events);
      }),
  );

const asProject = (body: unknown) => body as Project;
const asThread = (body: unknown) => (body as ThreadDetail).thread;

const claudeSpy = () =>
  spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      input.emit({ kind: "session", providerSessionId: "claude-sess-1" });
      return { finalText: "Wired the parser into the build.", providerSessionId: "claude-sess-1" };
    },
  );

afterEach(() => {
  (claudeAdapter.runTurn as { mockRestore?: () => void }).mockRestore?.();
});

const startLocalThread = (path: string, events: ServerPushEvent[]) =>
  Effect.gen(function* () {
    const project = asProject((yield* call("POST", "/api/projects", { path })).body);
    const created = yield* call("POST", "/api/threads", {
      projectId: project.id,
      prompt: "Wire the parser into the build",
      runtime: "local",
      branch: "main",
      modelSelection: SONNET_4_5,
    });
    yield* awaitTurn(events, { userMessage: "Wire the parser into the build" });
    return { project, thread: asThread(created.body) };
  });

describe("projects and bots on linked environments", () => {
  it("creates a remote project without checking the path on this disk", async () => {
    await runLinked(() =>
      Effect.gen(function* () {
        const created = yield* call("POST", "/api/projects", {
          path: "/home/ada/repo",
          environmentId: "env-ws",
        });
        expect(created.status).toBe(201);
        expect(asProject(created.body)).toMatchObject({
          path: "/home/ada/repo",
          name: "repo",
          environment: { id: "env-ws", name: "workstation" },
        });

        const branches = yield* call("GET", `/api/projects/${asProject(created.body).id}/branches`);
        expect(branches.body).toEqual([
          { name: "main", isCurrent: true, isDefault: true, isWorktree: false },
        ]);
      }),
    );
  });

  it("lets a linked machine hold a project at a path this machine already uses", async () => {
    const path = dirs.make("scuttle-env-repo-");
    await runLinked(() =>
      Effect.gen(function* () {
        const local = asProject((yield* call("POST", "/api/projects", { path })).body);
        const remote = yield* call("POST", "/api/projects", { path, environmentId: "env-ws" });
        expect(remote.status).toBe(201);
        expect(asProject(remote.body).id).not.toBe(local.id);
        expect(local.environment).toBeUndefined();
      }),
    );
  });

  it("rejects relative remote paths and environments the account has not linked", async () => {
    await runLinked(() =>
      Effect.gen(function* () {
        const relative = yield* call("POST", "/api/projects", {
          path: "repo",
          environmentId: "env-ws",
        });
        expect(relative.status).toBe(400);
        expect(relative.body).toEqual({
          error: "Enter an absolute folder path on workstation, such as /home/you/repo.",
        });

        const unknown = yield* call("POST", "/api/projects", {
          path: "/home/ada/repo",
          environmentId: "env-missing",
        });
        expect(unknown.status).toBe(400);
        expect(JSON.stringify(unknown.body)).toContain("is not linked");
      }),
    );
  });

  it("sends a bot for a linked project to its machine and saves nothing here", async () => {
    await runLinked(() =>
      Effect.gen(function* () {
        const project = asProject(
          (yield* call("POST", "/api/projects", {
            path: "/home/ada/repo",
            environmentId: "env-ws",
          })).body,
        );
        const created = yield* call("POST", "/api/agents", { projectId: project.id, name: "Ada" });
        expect(created.status).toBe(422);
        expect(created.body).toEqual({
          error: "Update Scuttle on workstation to create agents on it.",
        });

        const workspace = (yield* call("GET", "/api/workspace")).body as {
          readonly agents: ReadonlyArray<Agent>;
          readonly threads: ReadonlyArray<Thread>;
        };
        expect(workspace.agents.filter((entry) => entry.projectId === project.id)).toEqual([]);
        expect(workspace.threads.filter((entry) => entry.projectId === project.id)).toEqual([]);
      }),
    );
  });
  it("refuses a new thread on a linked machine before saving anything", async () => {
    await runLinked(() =>
      Effect.gen(function* () {
        const project = asProject(
          (yield* call("POST", "/api/projects", {
            path: "/home/ada/repo",
            environmentId: "env-ws",
          })).body,
        );
        const created = yield* call("POST", "/api/threads", {
          projectId: project.id,
          prompt: "Wire the parser into the build",
          runtime: "local",
          branch: "main",
          modelSelection: SONNET_4_5,
        });
        expect(created.status).toBe(400);
        expect(JSON.stringify(created.body)).toContain("can't start turns on workstation");

        const local = yield* call("POST", "/api/threads", {
          projectId: project.id,
          prompt: "Wire the parser into the build",
          runtime: "local",
          branch: "main",
          modelSelection: SONNET_4_5,
          environmentId: null,
        });
        expect(local.status).toBe(400);
        expect(JSON.stringify(local.body)).toContain("doesn't exist on This machine");

        const workspace = (yield* call("GET", "/api/workspace")).body as {
          readonly threads: ReadonlyArray<Thread>;
        };
        expect(workspace.threads.filter((entry) => entry.projectId === project.id)).toEqual([]);
      }),
    );
  });

  it("refuses a bot on This machine for a project that lives on a linked machine", async () => {
    await runLinked(() =>
      Effect.gen(function* () {
        const project = asProject(
          (yield* call("POST", "/api/projects", {
            path: "/home/ada/repo",
            environmentId: "env-ws",
          })).body,
        );
        const created = yield* call("POST", "/api/agents", {
          projectId: project.id,
          name: "Ada",
          environmentId: null,
        });
        expect(created).toEqual({
          status: 400,
          body: {
            error:
              "repo lives on workstation, and /home/ada/repo doesn't exist on This machine. Pick workstation, or add the folder on This machine.",
          },
        });
      }),
    );
  });
});

describe("moving a thread to another environment", () => {
  it("writes a handoff, resets the session, and records the move", async () => {
    const spy = claudeSpy();
    const path = dirs.make("scuttle-env-repo-");
    await runLinked((events) =>
      Effect.gen(function* () {
        const { thread } = yield* startLocalThread(path, events);
        const moved = yield* call("POST", `/api/threads/${thread.id}/handoff-environment`, {
          targetEnvironmentId: "env-ws",
          targetCwd: "/home/ada/repo",
        });
        expect(moved.status).toBe(200);
        const result = moved.body as {
          readonly thread: Thread;
          readonly handoff: { readonly summary: string; readonly afterTurnId: string | null };
        };
        expect(result.thread).toMatchObject({
          environment: { id: "env-ws", name: "workstation" },
          cwd: "/home/ada/repo",
          sessionEpoch: 1,
        });
        expect(result.thread.providerSessionId).toBeUndefined();
        expect(result.thread.activeSummary).toBe(result.handoff.summary);
        expect(result.handoff.summary).toStartWith(
          `# Environment handoff\nFrom: This machine, ${path}\nTo: workstation, /home/ada/repo`,
        );
        expect(result.handoff.summary).toContain("Wire the parser into the build");
        expect(result.handoff.afterTurnId).not.toBeNull();
        expect(events.some((event) => event.kind === "thread.environmentHandoff")).toBe(true);

        const detail = (yield* call("GET", `/api/threads/${thread.id}`)).body as ThreadDetail;
        expect(detail.environmentHandoffs).toHaveLength(1);
      }),
    );
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("refuses a second move to the same machine, unknown threads, and turns on the remote", async () => {
    claudeSpy();
    const path = dirs.make("scuttle-env-repo-");
    await runLinked((events) =>
      Effect.gen(function* () {
        const { thread } = yield* startLocalThread(path, events);
        const target = { targetEnvironmentId: "env-ws" };
        yield* call("POST", `/api/threads/${thread.id}/handoff-environment`, target);

        const again = yield* call("POST", `/api/threads/${thread.id}/handoff-environment`, target);
        expect(again).toEqual({
          status: 409,
          body: { error: "This thread already runs on workstation." },
        });

        const missing = yield* call("POST", "/api/threads/nope/handoff-environment", target);
        expect(missing.status).toBe(404);

        const turn = yield* call("POST", `/api/threads/${thread.id}/turns`, { prompt: "next" });
        expect(turn.status).toBe(400);
        expect(JSON.stringify(turn.body)).toContain("can't start turns on a linked environment");

        const rewind = yield* call("POST", `/api/threads/${thread.id}/rewind`, {
          checkpointOrdinal: 0,
          restoreFiles: true,
        });
        expect(rewind.status).toBe(400);
        expect(JSON.stringify(rewind.body)).toContain("files live on workstation");
      }),
    );
  });

  it("brings a thread back to this machine only into a folder that exists here", async () => {
    claudeSpy();
    const path = dirs.make("scuttle-env-repo-");
    await runLinked((events) =>
      Effect.gen(function* () {
        const { thread } = yield* startLocalThread(path, events);
        yield* call("POST", `/api/threads/${thread.id}/handoff-environment`, {
          targetEnvironmentId: "env-ws",
          targetCwd: "/home/ada/repo",
        });

        const missing = yield* call("POST", `/api/threads/${thread.id}/handoff-environment`, {
          targetEnvironmentId: null,
          targetCwd: "/definitely/not/here",
        });
        expect(missing.status).toBe(400);

        const back = yield* call("POST", `/api/threads/${thread.id}/handoff-environment`, {
          targetEnvironmentId: null,
        });
        expect(back.status).toBe(200);
        const result = back.body as { readonly thread: Thread };
        expect(result.thread.environment).toBeUndefined();
        expect(result.thread.cwd).toBe(path);
        expect(result.thread.sessionEpoch).toBe(2);
      }),
    );
  });

  it("moves a bot by moving its primary thread", async () => {
    const path = dirs.make("scuttle-env-repo-");
    await runLinked(() =>
      Effect.gen(function* () {
        const project = asProject((yield* call("POST", "/api/projects", { path })).body);
        const agent = (yield* call("POST", "/api/agents", { projectId: project.id, name: "Ada" }))
          .body as Agent;

        const moved = yield* call("POST", `/api/agents/${agent.id}/handoff-environment`, {
          targetEnvironmentId: "env-ws",
          targetCwd: "/home/ada/repo",
        });
        expect(moved.status).toBe(200);
        const result = moved.body as { readonly agent: Agent; readonly thread: Thread };
        expect(result.agent.environment).toMatchObject({ id: "env-ws", name: "workstation" });
        expect(result.thread.id).toBe(agent.primaryThreadId);

        const listed = (yield* call("GET", "/api/agents")).body as ReadonlyArray<Agent>;
        expect(listed.find((entry) => entry.id === agent.id)?.environment?.name).toBe(
          "workstation",
        );
      }),
    );
  });
});
