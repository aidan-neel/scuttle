import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { RepoContextScanResult } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as ServerConfig from "../../src/config.ts";
import { handleContextScanApiRequest } from "../../src/contextScanRoutes.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as RepoContextScanService from "../../src/services/contextScan/RepoContextScanService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as GitService from "../../src/services/GitService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { insertThreadRow } from "../../src/services/threadStore.ts";
import { type Fixture, makeFixture } from "./repoFixture.ts";

let fixture: Fixture;
beforeEach(() => {
  RepoContextScanService.clearRepoContextCache();
  fixture = makeFixture({ git: true });
  fixture.write("AGENTS.md", "# Rules");
  fixture.write(
    ".claude/skills/review/SKILL.md",
    "---\nname: Review\ndescription: Review code\n---\nx",
  );
  fixture.commit("seed", 40);
});
afterEach(() => fixture.dispose());

const call = (
  path: string,
  seed?: (db: Sqlite.SqliteDatabase["Service"]["db"]) => void,
  method = "GET",
) => {
  const configLayer = ServerConfig.layer({ dbPath: ":memory:" });
  const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
  const deps = Layer.mergeAll(sqliteLayer, GitService.layer, EventBus.layer);
  const layer = Layer.mergeAll(
    sqliteLayer,
    ProjectService.layer.pipe(Layer.provide(deps)),
    RepoContextScanService.layer,
  );
  const program = Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    seed?.(db);
    const url = new URL(`http://localhost${path}`);
    return yield* handleContextScanApiRequest(new Request(url.toString(), { method }), url);
  });
  return Effect.runPromise(program.pipe(Effect.provide(layer)));
};

const insertProject = (db: Sqlite.SqliteDatabase["Service"]["db"]) => {
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES ('proj-1', 'demo', ?, 1, 'main', ?, ?)",
  ).run(fixture.dir, now, now);
};

describe("GET /api/projects/:id/context-scan", () => {
  it("returns the git-dated scan of the project checkout without file bodies", async () => {
    const response = await call("/api/projects/proj-1/context-scan", insertProject);
    expect(response?.status).toBe(200);
    const body: unknown = await response?.json();
    const scan = Schema.decodeUnknownSync(RepoContextScanResult)(body);
    expect(scan.cwd).toBe(fixture.dir);
    expect(scan.rules.map((rule) => [rule.relPath, rule.ageDays > 0])).toEqual([
      ["AGENTS.md", true],
    ]);
    expect(scan.skills.map((skill) => skill.id)).toEqual(["review"]);
    expect(JSON.stringify(body)).not.toContain("# Rules");
  });

  it("answers 404 for an unknown project", async () => {
    const response = await call("/api/projects/missing/context-scan");
    expect(response?.status).toBe(404);
  });
});

describe("linked environments", () => {
  const seedLinked = (db: Sqlite.SqliteDatabase["Service"]["db"]) => {
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO projects (id, name, path, is_git_repo, default_branch, environment_id, environment_name, created_at, updated_at) VALUES ('proj-remote', 'remote', ?, 1, 'main', 'env-1', 'Linked box', ?, ?)",
    ).run(fixture.dir, now, now);
    insertProject(db);
    insertThreadRow(db, {
      id: ThreadId.make("thread-remote"),
      projectId: ProjectId.make("proj-1"),
      projectName: "demo",
      title: "T",
      runtime: "local",
      branch: "main",
      cwd: fixture.dir,
      modelSelection: {
        providerId: ProviderId.make("claude"),
        providerKind: "claude",
        model: "any-model",
      },
      runtimeMode: "auto",
      interactionMode: "default",
      status: { kind: "idle" },
      now,
    });
    db.prepare(
      "UPDATE threads SET environment_id = 'env-1', environment_name = 'Linked box' WHERE id = 'thread-remote'",
    ).run();
  };

  it("rejects a project bound to a linked environment with a 400 that names it", async () => {
    const response = await call("/api/projects/proj-remote/context-scan", seedLinked);
    expect(response?.status).toBe(400);
    expect(await response?.json()).toMatchObject({ error: expect.stringContaining("Linked box") });
    expect(RepoContextScanService.peekRepoContext({ cwd: fixture.dir })).toBeUndefined();
  });

  it("rejects a thread bound to a linked environment with a 400 that names it", async () => {
    const response = await call("/api/threads/thread-remote/context-scan", seedLinked);
    expect(response?.status).toBe(400);
    expect(await response?.json()).toMatchObject({ error: expect.stringContaining("Linked box") });
    expect(RepoContextScanService.peekRepoContext({ cwd: fixture.dir })).toBeUndefined();
  });

  it("still scans a local project and honors refresh=1", async () => {
    const response = await call("/api/projects/proj-1/context-scan?refresh=1", seedLinked);
    expect(response?.status).toBe(200);
  });
});

describe("GET /api/threads/:id/context-scan", () => {
  it("answers 404 for an unknown thread", async () => {
    const response = await call("/api/threads/missing/context-scan");
    expect(response?.status).toBe(404);
  });
});

describe("context scan route matching", () => {
  it("ignores other paths and methods", async () => {
    expect(await call("/api/projects/proj-1")).toBeNull();
    expect(await call("/api/projects/proj-1/context-scan", undefined, "POST")).toBeNull();
  });
});
