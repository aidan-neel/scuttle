import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Project } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../../src/persistence/Sqlite.ts";
import * as ProjectService from "../../../src/services/ProjectService.ts";
import * as WorktreeService from "../../../src/services/WorktreeService.ts";
import { handleWorktreeApiRequest } from "../../../src/worktreeRoutes.ts";
import { gitSync, makeTempGitRepo } from "../../support/gitRepo.ts";
import { useSharedApp } from "../../support/sharedApp.ts";

const IS_WINDOWS = process.platform === "win32";
const LONG_AGO = new Date("2026-01-01T00:00:00Z");

describe("worktree fleet", () => {
  const app = useSharedApp("scuttle-fleet-", { inMemoryDb: true });
  let count = 0;

  const makeProject = async (files: Readonly<Record<string, string>> = {}) => {
    count += 1;
    const repo = makeTempGitRepo(app.root(), `repo-${count}`, {
      files: { ".gitignore": ".env\n", "a.txt": "a\n", ...files },
    });
    const project = await app.run(
      Effect.flatMap(ProjectService.ProjectService, (projects) => projects.create({ path: repo })),
    );
    return { repo, project };
  };

  const withWorktrees = <A, E>(
    use: (worktrees: WorktreeService.WorktreeService["Service"]) => Effect.Effect<A, E>,
  ) => app.run(Effect.flatMap(WorktreeService.WorktreeService, use));

  const provision = (project: Project, name: string) =>
    withWorktrees((worktrees) =>
      worktrees.provision({
        project,
        baseBranch: "main",
        titleHint: name,
        threadId: name,
        branch: name,
        startFromOrigin: false,
        runSetupScript: true,
      }),
    );

  const request = async (method: string, project: Project, path: string, body?: unknown) => {
    const url = new URL(`http://scuttle.test/api/projects/${project.id}/${path}`);
    const response = await app.run(
      handleWorktreeApiRequest(
        new Request(url.href, {
          method,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        url,
      ),
    );
    if (response === null) throw new Error(`No route for ${method} ${path}`);
    return { status: response.status, body: await response.json() };
  };

  const age = (worktree: string) => {
    const gitDir = gitSync(worktree, "rev-parse", "--absolute-git-dir");
    for (const path of [
      worktree,
      ...["HEAD", "index", "logs/HEAD"].map((f) => NodePath.join(gitDir, f)),
    ]) {
      NodeFS.utimesSync(path, LONG_AGO, LONG_AGO);
    }
  };

  it.skipIf(IS_WINDOWS)("isolates two worktrees before their setup scripts run", async () => {
    const { repo, project } = await makeProject();
    NodeFS.writeFileSync(
      NodePath.join(repo, ".env"),
      "PORT=3000\nDATABASE_URL=postgres://localhost/shop\n",
    );
    const saved = await app.run(
      Effect.flatMap(ProjectService.ProjectService, (projects) =>
        projects.update(project.id, {
          worktreeSetupScript:
            '. ./.env && echo "$SCUTTLE_SLOT $SCUTTLE_PORT $CONDUCTOR_PORT $PORT $DATABASE_URL $SCUTTLE_ROOT_PATH"',
        }),
      ),
    );
    const [first, second] = [await provision(saved, "one"), await provision(saved, "two")];
    for (const { isolation, setup } of [first, second]) {
      const { slot = 0, port = 0 } = isolation.slot ?? {};
      expect(slot).toBeGreaterThan(0);
      expect(setup?.output).toBe(
        `${slot} ${port} ${port} ${port} postgres://localhost/shop_slot_${slot} ${repo}`,
      );
    }
    expect(first.isolation.slot?.port).not.toBe(second.isolation.slot?.port);

    const slots = await request("GET", project, "worktrees/slots");
    expect(slots.body).toEqual([first.isolation.slot, second.isolation.slot]);
    const listed = await withWorktrees((w) => w.listProjectWorktrees(project.id));
    expect(listed.map(({ slot }) => slot)).toEqual([
      undefined,
      first.isolation.slot?.slot,
      second.isolation.slot?.slot,
    ]);
  });

  it.skipIf(IS_WINDOWS)(
    "runs the archive script and frees the slot when a worktree goes",
    async () => {
      const { repo, project } = await makeProject();
      const log = NodePath.join(app.root(), "archived.txt");
      NodeFS.writeFileSync(
        NodePath.join(repo, "conductor.json"),
        JSON.stringify({
          scripts: { archive: `echo "$CONDUCTOR_WORKSPACE_NAME" >> ${log}; exit 1` },
        }),
      );
      const before = await provision(project, "before-import");
      const remove = (path: string) =>
        withWorktrees((w) => w.removeProjectWorktree(project.id, { path }));
      await remove(before.worktreePath);
      expect(NodeFS.existsSync(log)).toBe(false);

      await withWorktrees((w) => w.importConductor(project.id, {}));
      const after = await provision(project, "after-import");
      expect(after.isolation.slot?.slot).toBe(before.isolation.slot?.slot);
      gitSync(repo, "worktree", "lock", after.worktreePath);
      await expect(remove(after.worktreePath)).rejects.toThrow();
      expect(NodeFS.existsSync(log)).toBe(false);
      gitSync(repo, "worktree", "unlock", after.worktreePath);
      await remove(after.worktreePath);
      expect(NodeFS.readFileSync(log, "utf8").trim()).toBe(NodePath.basename(after.worktreePath));
      expect(NodeFS.existsSync(after.worktreePath)).toBe(false);
      expect(await withWorktrees((w) => w.projectSlots(project.id))).toEqual([]);
    },
  );

  it("imports Conductor scripts only when asked, and never over others by accident", async () => {
    const { project } = await makeProject({
      ".conductor/settings.toml": '[scripts]\nsetup = "echo theirs"\nrun = "bun dev"\n',
    });
    const found = await request("GET", project, "worktree-config");
    expect(found.body).toMatchObject({
      setupScript: null,
      hooks: { run: null, archive: null },
      conductor: { kind: "found", config: { setup: "echo theirs" } },
    });
    const imported = await request("POST", project, "worktree-config/import");
    expect(imported.body).toMatchObject({ setupScript: "echo theirs", hooks: { run: "bun dev" } });

    await app.run(
      Effect.flatMap(ProjectService.ProjectService, (projects) =>
        projects.update(project.id, { worktreeSetupScript: "echo mine" }),
      ),
    );
    expect((await request("POST", project, "worktree-config/import")).status).toBe(409);
    const forced = await request("POST", project, "worktree-config/import", { overwrite: true });
    expect(forced.body).toMatchObject({ setupScript: "echo theirs" });
  });

  it("cleans up only idle, clean, unused worktrees", async () => {
    const { repo, project } = await makeProject();
    const make = async (name: string) => (await provision(project, name)).worktreePath;
    const [idle, dirty, recent, locked] = [
      await make("idle"),
      await make("dirty"),
      await make("recent"),
      await make("locked"),
    ];
    const foreign = NodePath.join(app.root(), `foreign-${count}`);
    gitSync(repo, "worktree", "add", "-q", "-b", "foreign", foreign);
    gitSync(repo, "worktree", "lock", locked);
    NodeFS.writeFileSync(NodePath.join(dirty, "notes.txt"), "unsaved\n");
    for (const path of [idle, dirty, locked, foreign]) age(path);

    const preview = await request("POST", project, "worktrees/cleanup", { dryRun: true });
    expect(preview.body).toMatchObject({ dryRun: true, removed: [{ path: idle }], kept: [] });
    expect(NodeFS.existsSync(idle)).toBe(true);
    expect((await request("GET", project, "worktrees/stale")).body).toMatchObject([{ path: idle }]);

    const done = await request("POST", project, "worktrees/cleanup", { paths: [idle, recent] });
    expect(done.body).toMatchObject({ removed: [{ path: idle }], kept: [{ path: recent }] });
    expect(NodeFS.existsSync(idle)).toBe(false);
    for (const path of [dirty, recent, locked, foreign]) expect(NodeFS.existsSync(path)).toBe(true);
    const slots = await withWorktrees((w) => w.projectSlots(project.id));
    expect(slots.map(({ path }) => path)).not.toContain(idle);
    expect(gitSync(repo, "worktree", "list")).not.toContain(idle);
  });

  it("keeps an idle worktree that a thread uses", async () => {
    const { project } = await makeProject();
    const { worktreePath } = await provision(project, "in-use");
    age(worktreePath);
    await app.run(
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        db.query(
          `INSERT INTO threads
             (id, project_id, project_name, title, runtime, branch, cwd, worktree_path, provider_id,
              provider_kind, model, runtime_mode, interaction_mode, status_json, created_at, updated_at)
           VALUES ('t-in-use', ?, 'P', 'Busy', 'worktree', 'in-use', ?, ?, 'claude', 'claude', 'm',
                   'auto', 'default', '{"kind":"idle"}', '2026', '2026')`,
        ).run(project.id, worktreePath, worktreePath);
      }),
    );
    expect((await request("GET", project, "worktrees/stale")).body).toEqual([]);
  });

  it("reports disk use and overlapping work", async () => {
    const { project } = await makeProject();
    const trees = [await provision(project, "left"), await provision(project, "right")];
    for (const { worktreePath, branch } of trees) {
      NodeFS.writeFileSync(NodePath.join(worktreePath, "a.txt"), `${branch}\n`);
      gitSync(worktreePath, "commit", "-qam", branch);
    }
    const usage = await withWorktrees((w) => w.diskUsage(project.id));
    expect(usage.worktrees).toHaveLength(3);
    expect(usage.worktreeBytes).toBeGreaterThan(0);
    expect((await request("GET", project, "worktrees/disk-usage")).body).toMatchObject({
      worktrees: [{ isMain: true }, { isMain: false }, { isMain: false }],
    });
    const { body: report } = await request("GET", project, "worktrees/overlaps");
    expect(report).toMatchObject({
      checked: 2,
      skipped: 0,
      overlaps: [{ risk: "conflict", files: [{ path: "a.txt", status: "conflict" }] }],
    });
  });
});
