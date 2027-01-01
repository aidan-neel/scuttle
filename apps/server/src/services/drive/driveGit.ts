import * as fs from "node:fs";
import * as path from "node:path";
import type { DriveRevision } from "@scuttle/contracts";
import { DriveRevisionId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { runCommand } from "../gitForge/processRunner.ts";
import { checkedPath, DriveError, driveError } from "./drivePaths.ts";

const git = Effect.fn("DriveGit.run")(function* (root: string, args: string[], allowed = [0]) {
  const result = yield* runCommand(
    [
      "git",
      "--literal-pathspecs",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      ...args,
    ],
    {
      cwd: root,
      env: {
        GIT_DIR: path.resolve(root, ".git"),
        GIT_WORK_TREE: path.resolve(root),
        GIT_INDEX_FILE: path.resolve(root, ".git/index"),
        GIT_AUTHOR_NAME: "Scuttle Drive",
        GIT_AUTHOR_EMAIL: "drive@scuttle.local",
        GIT_COMMITTER_NAME: "Scuttle Drive",
        GIT_COMMITTER_EMAIL: "drive@scuttle.local",
      },
    },
  );
  if (!allowed.includes(result.exitCode))
    return yield* new DriveError({ message: result.stderr.trim() || "Drive git operation failed" });
  return result.stdout;
});

export const ensureDriveGit = Effect.fn("DriveGit.ensure")(function* (root: string) {
  const exists = yield* Effect.try({
    try: () => {
      const repo = fs.lstatSync(path.join(root, ".git"), { throwIfNoEntry: false });
      if (repo && !repo.isDirectory())
        throw new DriveError({ message: "Invalid Drive repository" });
      fs.mkdirSync(root, { recursive: true });
      return !!repo;
    },
    catch: driveError,
  });
  if (!exists) yield* git(root, ["init", "-q"]);
});

const head = Effect.fn("DriveGit.head")(function* (root: string) {
  const sha = (yield* git(root, ["rev-parse", "--verify", "--quiet", "HEAD"], [0, 1])).trim();
  return sha ? DriveRevisionId.make(sha) : null;
});

export const commitDriveChange = Effect.fn("DriveGit.commit")(function* (
  root: string,
  paths: readonly string[],
  message: string,
) {
  if (!paths.length) return yield* new DriveError({ message: "Missing Drive paths" });
  yield* Effect.try({ try: () => paths.forEach((p) => checkedPath(root, p)), catch: driveError });
  yield* ensureDriveGit(root);
  yield* git(root, ["add", "-f", "-A", "--", ...paths]);
  const changed = yield* git(root, ["diff", "--cached", "--name-only", "-z", "--", ...paths]);
  if (changed) yield* git(root, ["commit", "-q", "-m", message, "--only", "--", ...paths]);
  return yield* head(root);
});

export const listDriveRevisions = Effect.fn("DriveGit.list")(function* (
  root: string,
  prefix: string,
  limit = 50,
) {
  yield* Effect.try({ try: () => checkedPath(root, prefix), catch: driveError });
  yield* ensureDriveGit(root);
  if (!Number.isSafeInteger(limit) || limit < 1 || !(yield* head(root))) return [];
  const log = yield* git(root, [
    "log",
    `-n${limit}`,
    "-z",
    "--format=%x00%H%x00%cI%x00%an%x00%s",
    "--name-only",
    "--no-renames",
    "--",
    prefix,
  ]);
  return parseRevisions(log);
});

function parseRevisions(log: string) {
  const revisions: DriveRevision[] = [];
  for (const record of log.slice(1).split("\0\0")) {
    const [id, timestamp, author, message, ...files] = record.split("\0");
    if (!id || !timestamp || !author || message === undefined) continue;
    const changedPaths = files.filter(Boolean).map((file) => file.replace(/^\n/, ""));
    revisions.push({ id: DriveRevisionId.make(id), timestamp, author, message, changedPaths });
  }
  return revisions;
}

const validRevision = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

export const readDriveFileAtRevision = Effect.fn("DriveGit.readFileAtRevision")(function* (
  root: string,
  prefix: string,
  id: string,
  relativePath: string,
) {
  if (!validRevision.test(id)) return yield* new DriveError({ message: "Invalid Drive revision" });
  const target = `${prefix}/${relativePath}`;
  yield* Effect.try({ try: () => checkedPath(root, target), catch: driveError });
  yield* ensureDriveGit(root);
  const entry = yield* git(root, ["ls-tree", "-z", id + "^{commit}", "--", target]);
  if (!/^100(?:644|755) blob /.test(entry))
    return yield* new DriveError({ message: "File missing from Drive revision" });
  const content = yield* git(root, ["show", `${id}:${target}`]);
  const updatedAt = (yield* git(root, ["show", "-s", "--format=%cI", id])).trim();
  return { path: relativePath, revisionId: DriveRevisionId.make(id), updatedAt, content };
});

export const restoreDriveRevision = Effect.fn("DriveGit.restore")(function* (
  root: string,
  prefix: string,
  id: string,
  relativePath?: string,
) {
  const target = relativePath === undefined ? prefix : `${prefix}/${relativePath}`;
  yield* Effect.try({ try: () => checkedPath(root, target), catch: driveError });
  if (!validRevision.test(id)) return yield* new DriveError({ message: "Invalid Drive revision" });
  yield* ensureDriveGit(root);
  const snapshot = yield* git(root, ["ls-tree", "-z", id + "^{commit}", "--", target]);
  if (!snapshot) {
    const deletion = yield* git(root, [
      "diff-tree",
      "--no-commit-id",
      "-r",
      "--diff-filter=D",
      "--name-only",
      "-z",
      id,
      "--",
      target,
    ]);
    if (!deletion) return yield* new DriveError({ message: "Path missing from Drive revision" });
  }
  // Without --no-overlay, checkout leaves files added after the snapshot in place.
  yield* git(root, ["checkout", "--no-overlay", id, "--", target]);
  const message = `Restore ${target} to ${id.slice(0, 7)}`;
  yield* git(root, ["commit", "--allow-empty", "-q", "-m", message, "--only", "--", target]);
  // Path-filtered logs omit empty commits when the requested content is already current.
  const log = yield* git(root, [
    "log",
    "-1",
    "-z",
    "--format=%x00%H%x00%cI%x00%an%x00%s",
    "--name-only",
    "--no-renames",
  ]);
  const [revision] = parseRevisions(log);
  if (!revision) return yield* new DriveError({ message: "Missing restore revision" });
  return revision;
});
