import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as GitService from "../../src/services/GitService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();

const run = <A>(
  body: Effect.Effect<A, unknown, ProjectService.ProjectService | Sqlite.SqliteDatabase>,
) => {
  const configLayer = ServerConfig.layer({ dbPath: ":memory:" });
  const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
  const deps = Layer.mergeAll(sqliteLayer, GitService.layer, EventBus.layer);
  const layer = Layer.mergeAll(sqliteLayer, ProjectService.layer.pipe(Layer.provide(deps)));

  return Effect.runPromise(body.pipe(Effect.provide(layer)));
};

const insertProject = (path: string, environment: { id: string; name: string } | null) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO projects (id, name, path, is_git_repo, default_branch, environment_id, environment_name, created_at, updated_at)
       VALUES (?, 'p', ?, 0, 'main', ?, ?, ?, ?)`,
    ).run(crypto.randomUUID(), path, environment?.id ?? null, environment?.name ?? null, now, now);

    const projects = yield* ProjectService.ProjectService;
    const listed = yield* projects.list();

    return listed.find((project) => project.path === path);
  });

describe("ProjectService folderMissing", () => {
  it("flags a local project whose folder is not on this disk", async () => {
    const gone = `${dirs.make("scuttle-folder-")}/gone`;
    const project = await run(insertProject(gone, null));

    expect(project?.folderMissing).toBe(true);
  });

  it("does not flag a local project whose folder exists", async () => {
    const dir = dirs.make("scuttle-folder-");
    const project = await run(insertProject(dir, null));

    expect(project).toBeDefined();
    expect(project).not.toHaveProperty("folderMissing");
  });

  it("does not flag a project on a linked machine even when the folder is absent here", async () => {
    const gone = `${dirs.make("scuttle-folder-")}/gone`;
    const project = await run(insertProject(gone, { id: "env_abc", name: "box-1" }));

    expect(project).toBeDefined();
    expect(project).not.toHaveProperty("folderMissing");
  });
});
