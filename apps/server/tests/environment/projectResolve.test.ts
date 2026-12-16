import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { CloudProjectId, ResolveProjectResult } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { resolveProject } from "../../src/services/projectResolve.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { makeAppLayer } from "../../src/server.ts";
import { apiRequest, runApp } from "../support/appRun.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();
const decodeResolveResult = Schema.decodeUnknownSync(ResolveProjectResult);

const appLayer = () =>
  makeAppLayer({
    dbPath: ":memory:",
    dataDir: dirs.make("scuttle-resolve-data-"),
    seedCwdProject: false,
  });

const expectResolved = (result: ResolveProjectResult) => {
  if (result.kind !== "resolved") {
    throw new Error(`Expected resolved result, received: ${result.message}`);
  }
  return result;
};

const expectUnresolved = (result: ResolveProjectResult) => {
  if (result.kind !== "unresolved") {
    throw new Error(`Expected unresolved result, received ${result.matchedBy}`);
  }
  return result;
};

describe("project resolve", () => {
  it("resolves a local project by id and reports missing ids as unresolved", async () => {
    const repo = makeTempGitRepo(dirs.make("scuttle-resolve-repo-"), "repo");
    await runApp(
      () =>
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const project = yield* projects.create({ path: repo, name: "Repo" });

          const exact = expectResolved(
            yield* resolveProject({ kind: "id", projectId: project.id }),
          );
          expect(exact.matchedBy).toBe("id");
          expect(exact.project).toMatchObject({
            id: project.id,
            name: "Repo",
            path: repo,
            cloudProjectId: null,
            isScratch: false,
          });
          expect(exact.alternatives).toEqual([]);

          const missing = expectUnresolved(
            yield* resolveProject({ kind: "id", projectId: ProjectId.make("missing-project") }),
          );
          expect(missing.reason).toBe("not-found");
          expect(missing.projects.map((candidate) => candidate.id)).toEqual([project.id]);
          expect(missing.omittedCount).toBe(0);
          expect(missing.message).toContain("Repo");
        }),
      appLayer(),
    );
  });

  it("resolves cwd by exact path, nested subdirectory, and deepest project", async () => {
    const root = dirs.make("scuttle-resolve-cwd-");
    const outer = makeTempGitRepo(root, "outer");
    const inner = makeTempGitRepo(outer, "inner");
    const deep = NodePath.join(inner, "src", "deep");
    NodeFS.mkdirSync(deep, { recursive: true });
    const unregistered = NodePath.join(root, "unregistered");
    NodeFS.mkdirSync(unregistered);

    await runApp(
      () =>
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const outerProject = yield* projects.create({ path: outer, name: "Outer" });
          const innerProject = yield* projects.create({ path: inner, name: "Inner" });

          const exact = expectResolved(
            yield* resolveProject({ kind: "cwd", cwd: outer, create: false }),
          );
          expect(exact.matchedBy).toBe("cwd");
          expect(exact.project.id).toBe(outerProject.id);

          const deepest = expectResolved(
            yield* resolveProject({ kind: "cwd", cwd: deep, create: false }),
          );
          expect(deepest.matchedBy).toBe("cwd");
          expect(deepest.project.id).toBe(innerProject.id);

          const notRegistered = expectUnresolved(
            yield* resolveProject({ kind: "cwd", cwd: unregistered, create: false }),
          );
          expect(notRegistered.reason).toBe("not-found");
          expect(notRegistered.message).toContain(unregistered);

          const created = expectResolved(
            yield* resolveProject({ kind: "cwd", cwd: unregistered, create: true }),
          );
          expect(created.matchedBy).toBe("cwd-created");
          expect(created.project.path).toBe(NodePath.resolve(unregistered));
          expect(created.project.isScratch).toBe(false);

          const missing = expectUnresolved(
            yield* resolveProject({
              kind: "cwd",
              cwd: NodePath.join(root, "does-not-exist"),
              create: true,
            }),
          );
          expect(missing.reason).toBe("invalid-cwd");
        }),
      appLayer(),
    );
  });

  it("ensures and resolves the scratch project", async () => {
    await runApp(
      () =>
        Effect.gen(function* () {
          const first = expectResolved(yield* resolveProject({ kind: "scratch" }));
          expect(first.matchedBy).toBe("scratch");
          expect(first.project.isScratch).toBe(true);
          expect(first.project.name).toBe("No project");
          expect(first.alternatives).toEqual([]);

          const second = expectResolved(yield* resolveProject({ kind: "scratch" }));
          expect(second.project.id).toBe(first.project.id);
        }),
      appLayer(),
    );
  });

  it("resolves git remotes, breaks ties by recent activity, and reports missing remotes", async () => {
    const root = dirs.make("scuttle-resolve-remote-");
    const single = makeTempGitRepo(root, "single", {
      origin: "https://github.com/Acme/App.git",
    });
    const older = makeTempGitRepo(root, "older", {
      origin: "https://github.com/acme/shared.git",
    });
    const newer = makeTempGitRepo(root, "newer", {
      origin: "git@github.com:acme/shared.git",
    });

    await runApp(
      () =>
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const { db } = yield* Sqlite.SqliteDatabase;
          const singleProject = yield* projects.create({ path: single, name: "Single" });
          const olderProject = yield* projects.create({ path: older, name: "Older" });
          const newerProject = yield* projects.create({ path: newer, name: "Newer" });
          db.prepare("UPDATE projects SET last_activity_at = ? WHERE id = ?").run(
            "2026-01-01T00:00:00.000Z",
            olderProject.id,
          );
          db.prepare("UPDATE projects SET last_activity_at = ? WHERE id = ?").run(
            "2026-06-01T00:00:00.000Z",
            newerProject.id,
          );

          const matched = expectResolved(
            yield* resolveProject({
              kind: "git-remote",
              cloudProjectId: CloudProjectId.make("GitHub:Acme/App"),
            }),
          );
          expect(matched.matchedBy).toBe("git-remote");
          expect(matched.project.id).toBe(singleProject.id);
          expect(String(matched.project.cloudProjectId)).toBe("github:acme/app");

          const tied = expectResolved(
            yield* resolveProject({
              kind: "git-remote",
              cloudProjectId: CloudProjectId.make("github:acme/shared"),
            }),
          );
          expect(tied.project.id).toBe(newerProject.id);
          expect(tied.alternatives.map((candidate) => candidate.id)).toEqual([olderProject.id]);

          const noRemote = expectUnresolved(
            yield* resolveProject({ kind: "git-remote", cloudProjectId: null }),
          );
          expect(noRemote.reason).toBe("no-git-remote");

          const notFound = expectUnresolved(
            yield* resolveProject({
              kind: "git-remote",
              cloudProjectId: CloudProjectId.make("github:nobody/nothing"),
            }),
          );
          expect(notFound.reason).toBe("not-found");
        }),
      appLayer(),
    );
  });

  it("caps unresolved project candidates at 12 and reports the omitted count", async () => {
    await runApp(
      () =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const insert = db.prepare(
            `INSERT INTO projects (id, name, path, is_git_repo, is_scratch, default_branch, created_at, updated_at)
             VALUES (?, ?, ?, 0, 0, 'main', ?, ?)`,
          );
          for (let index = 0; index < 14; index += 1) {
            const stamp = new Date(Date.UTC(2026, 0, index + 1)).toISOString();
            insert.run(`p${index}`, `P${index}`, `/tmp/missing-${index}`, stamp, stamp);
          }

          const unresolved = expectUnresolved(
            yield* resolveProject({
              kind: "git-remote",
              cloudProjectId: CloudProjectId.make("github:missing/project"),
            }),
          );
          expect(unresolved.reason).toBe("not-found");
          expect(unresolved.projects).toHaveLength(12);
          expect(unresolved.projects.map((candidate) => candidate.name)).toEqual([
            "P13",
            "P12",
            "P11",
            "P10",
            "P9",
            "P8",
            "P7",
            "P6",
            "P5",
            "P4",
            "P3",
            "P2",
          ]);
          expect(unresolved.omittedCount).toBe(2);
          expect(unresolved.message).toContain("plus 2 more");
        }),
      appLayer(),
    );
  });

  it("serves POST /api/projects/resolve", async () => {
    const projectDir = dirs.make("scuttle-resolve-http-");
    await runApp(
      () =>
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const project = yield* projects.create({ path: projectDir, name: "HTTP" });

          const resolvedResponse = yield* apiRequest("POST", "/api/projects/resolve", {
            target: { kind: "id", projectId: project.id },
          });
          if (resolvedResponse === null) throw new Error("No response from resolve route.");
          expect(resolvedResponse.status).toBe(200);
          const rawResolved: unknown = yield* Effect.promise(() => resolvedResponse.json());
          const resolved = expectResolved(decodeResolveResult(rawResolved));
          expect(resolved.matchedBy).toBe("id");
          expect(resolved.project.id).toBe(project.id);

          const badResponse = yield* apiRequest("POST", "/api/projects/resolve", {
            target: { kind: "unknown" },
          });
          expect(badResponse?.status).toBe(400);
        }),
      appLayer(),
    );
  });
});
