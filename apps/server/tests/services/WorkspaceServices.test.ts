import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { presentToolActivity } from "../../src/providers/toolLabel.ts";
import { startScuttleServer } from "../../src/server.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as GitService from "../../src/services/GitService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import { signedInFetch } from "../support/signedIn.ts";

const makeTestLayer = () => {
  const configLayer = ServerConfig.layer({ dbPath: ":memory:" });
  const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
  const eventBusLayer = EventBus.layer;
  const gitLayer = GitService.layer;
  const projectLayer = ProjectService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(gitLayer),
    Layer.provide(eventBusLayer),
  );
  const providerLayer = ProviderService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  return Layer.mergeAll(
    configLayer,
    sqliteLayer,
    eventBusLayer,
    gitLayer,
    projectLayer,
    providerLayer,
  );
};

describe("Workspace server services", () => {
  it("seeds the current workspace project and lists its branches", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const list = yield* projects.list();
        expect(list.length).toBeGreaterThanOrEqual(1);
        const first = list[0]!;
        const branches = yield* projects.listBranches(first.id);
        return { first, branches };
      }).pipe(Effect.provide(makeTestLayer())),
    );

    expect(result.first.name.length).toBeGreaterThan(0);
    expect(result.branches.length).toBeGreaterThanOrEqual(1);
  });

  it("seeds all built-in multi-harness providers", async () => {
    const snapshots = await Effect.runPromise(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        return yield* providers.listSnapshots();
      }).pipe(Effect.provide(makeTestLayer())),
    );

    const kinds = snapshots.map((item) => item.kind);
    expect(kinds).toContain("claude");
    expect(kinds).toContain("codex");
    expect(kinds).toContain("antigravity");
    expect(kinds).toContain("opencode");
    expect(kinds).toContain("devin");
    expect(kinds).toContain("mistral-vibe");
    expect(kinds).toContain("cursor");
  });

  it("formats Capy-style present and past tense tool labels", () => {
    const bash = presentToolActivity("Bash", { command: "git status" });
    expect(bash.activeLabel).toBe("Running a script");
    expect(bash.label).toBe("Ran a script");
    expect(bash.detail).toBe("git status");

    const read = presentToolActivity("Read", { file_path: "/repo/apps/server/src/server.ts" });
    expect(read.activeLabel).toBe("Reading src/server.ts");
    expect(read.label).toBe("Read src/server.ts");

    const search = presentToolActivity("Grep", { pattern: "ThreadService" });
    expect(search.activeLabel).toBe('Searching "ThreadService"');
    expect(search.label).toBe('Searched "ThreadService"');
  });

  it("serves /api/workspace and /api/providers over live HTTP", async () => {
    const server = await startScuttleServer({ port: 0, dbPath: ":memory:" });
    const fetch = signedInFetch(server);
    try {
      const wsRes = await fetch(`${server.url}/api/workspace`);
      expect(wsRes.status).toBe(200);
      const workspace = (await wsRes.json()) as {
        projects: unknown[];
        threads: unknown[];
        providers: { kind: string }[];
      };
      expect(workspace.projects.length).toBeGreaterThanOrEqual(1);
      expect(workspace.providers.length).toBe(8);

      const resources = await fetch(`${server.url}/api/system/resources`);
      expect(resources.status).toBe(200);
      expect(await resources.json()).toMatchObject({
        latest: { activeWorkers: 0, server: { rssBytes: expect.any(Number) } },
      });

      const dirRes = await fetch(`${server.url}/api/fs/list`);
      expect(dirRes.status).toBe(200);
    } finally {
      await server.stop();
    }
  });

  it("skips seeding the cwd project when seedCwdProject is false", async () => {
    const server = await startScuttleServer({
      port: 0,
      dbPath: ":memory:",
      seedCwdProject: false,
    });
    const fetch = signedInFetch(server);
    try {
      const wsRes = await fetch(`${server.url}/api/workspace`);
      expect(wsRes.status).toBe(200);
      const workspace = (await wsRes.json()) as {
        projects: unknown[];
        agents: unknown[];
      };
      expect(workspace.projects).toEqual([]);
      expect(workspace.agents).toEqual([]);
    } finally {
      await server.stop();
    }
  });

  it("serves repeated workspace reads from cache and invalidates after a write", async () => {
    const server = await startScuttleServer({ port: 0, dbPath: ":memory:" });
    const fetch = signedInFetch(server);
    try {
      const first = await (await fetch(`${server.url}/api/workspace`)).text();
      const { agents, threads } = JSON.parse(first);
      expect(threads).toMatchObject([{ id: agents[0].primaryThreadId }]);

      const second = await (await fetch(`${server.url}/api/workspace`)).text();
      expect(second).toBe(first);
      expect(second).not.toContain("Workspace cache update");

      const update = await fetch(`${server.url}/api/global-agent-context`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: "Workspace cache update" }),
      });
      expect(update.status).toBe(200);

      const third = await (await fetch(`${server.url}/api/workspace`)).text();
      expect(third).not.toBe(first);
      expect(third).toContain("Workspace cache update");
    } finally {
      await server.stop();
    }
  });
});
