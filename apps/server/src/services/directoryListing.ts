import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  type DirectoryEntry,
  DirectoryListing,
  type EnvironmentId,
  isWorkspacePath,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import { expandHome } from "../providers/catalog.ts";
import type {
  EnvironmentTransport,
  RemoteTransportError,
} from "./environment/remote/EnvironmentTransport.ts";

const describeFailure = ({ reason, detail, status }: RemoteTransportError) => {
  if (reason === "outdated") return "Update Scuttle on the remote machine.";
  if (detail.startsWith("Still connecting to "))
    return "SSH is still connecting. Try again shortly.";
  if (reason === "offline" || reason === "timeout") return "Machine offline.";
  if (
    status === 403 ||
    detail.includes("Permission denied") ||
    detail.includes("Cannot read directory")
  )
    return "Permission denied.";
  if (detail.includes("Directory not found")) return "Folder not found.";
  return "Couldn’t open this folder.";
};

export const listRemoteDirectory = Effect.fn("ProjectService.listRemoteDirectory")(function* (
  transport: Option.Option<EnvironmentTransport["Service"]>,
  id: EnvironmentId,
  path?: string,
) {
  if (transport._tag === "None") return yield* Effect.fail("Machine unavailable.");
  if (path !== undefined && !isWorkspacePath(path))
    return yield* Effect.fail("Enter an absolute path.");
  const query = path === undefined ? "" : `?${new URLSearchParams({ path })}`;
  return yield* transport.value
    .call(id, { method: "GET", path: `/api/fs/list${query}` }, DirectoryListing)
    .pipe(Effect.mapError(describeFailure));
});

const IGNORED_DIRS = new Set(["node_modules", "dist", "target", ".git"]);
const DIRECTORY_PROBE_CONCURRENCY = 32;

export const listLocalDirectory = Effect.fn("ProjectService.listLocalDirectory")(function* (
  rawPath?: string,
  includeFiles = false,
) {
  const target =
    rawPath && rawPath.trim().length > 0 ? NodePath.resolve(expandHome(rawPath)) : NodeOS.homedir();
  const rawEntries = yield* Effect.tryPromise({
    try: () => NodeFS.promises.readdir(target, { withFileTypes: true }),
    catch: (error) => {
      const code = error instanceof Error && "code" in error ? error.code : null;
      if (code === "ENOENT" || code === "ENOTDIR") return `Directory not found: ${target}`;
      if (code === "EACCES" || code === "EPERM") return "Permission denied.";
      return `Cannot read directory: ${target}`;
    },
  });

  const visible = rawEntries.filter((dirent) => !dirent.name.startsWith("."));
  const entries = yield* Effect.forEach(
    visible,
    (dirent) =>
      Effect.promise(async (): Promise<DirectoryEntry | null> => {
        const fullPath = NodePath.join(target, dirent.name);
        if (dirent.isDirectory()) {
          if (includeFiles && IGNORED_DIRS.has(dirent.name)) return null;
          const isGitRepo = await NodeFS.promises.access(NodePath.join(fullPath, ".git")).then(
            () => true,
            () => false,
          );

          return {
            name: dirent.name,
            path: fullPath,
            isGitRepo,
            ...(includeFiles ? { kind: "directory" as const } : {}),
          };
        }
        if (includeFiles && dirent.isFile()) {
          return { name: dirent.name, path: fullPath, isGitRepo: false, kind: "file" };
        }

        return null;
      }),
    { concurrency: DIRECTORY_PROBE_CONCURRENCY },
  ).pipe(Effect.map((probed) => probed.filter((entry) => entry !== null)));
  entries.sort((a, b) => {
    const aFile = a.kind === "file" ? 1 : 0;
    const bFile = b.kind === "file" ? 1 : 0;
    if (aFile !== bFile) return aFile - bFile;
    if (a.isGitRepo !== b.isGitRepo) return a.isGitRepo ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const parent = NodePath.dirname(target);
  return {
    path: target,
    parentPath: parent !== target ? parent : null,
    entries: entries.slice(0, includeFiles ? 200 : 100),
  };
});
