import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Schema } from "effect";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RepoContextScanResult } from "@scuttle/contracts";
import * as ServerConfig from "../../src/config.ts";
import { handleContextScanApiRequest } from "../../src/contextScanRoutes.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as RepoContextScanService from "../../src/services/contextScan/RepoContextScanService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as GitService from "../../src/services/GitService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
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
