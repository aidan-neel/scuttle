import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { WorktreeDependencyResult } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { commandFailure, type CommandRunner, runCommand } from "../gitForge/processRunner.ts";
import {
  cloneCommand,
  compareGroup,
  type DependencyGroup,
  groupByLockfile,
  installCommand,
  isYarnBerryLockfile,
  linksToAbsolutePath,
} from "./dependencyPlan.ts";
import { runGit, trimSetupOutput } from "./gitWorktree.ts";
import { worktreeSetupGate } from "./setupGate.ts";

const CLONE_TIMEOUT_MS = 120_000;
const INSTALL_TIMEOUT_MS = 300_000;

export interface DependencyTools {
  readonly platform: NodeJS.Platform;
  readonly run: CommandRunner;
  /** Whether `file` can be cloned into `folder` without copying its data. */
  readonly canClone: (file: string, folder: string) => Effect.Effect<boolean>;
}

const probeClone = async (file: string, folder: string): Promise<boolean> => {
  const probe = NodePath.join(folder, `.scuttle-clone-${crypto.randomUUID()}`);
  try {
    await NodeFS.promises.copyFile(file, probe, NodeFS.constants.COPYFILE_FICLONE_FORCE);
    return true;
  } catch {
    return false;
  } finally {
    await NodeFS.promises.rm(probe, { force: true });
  }
};

const defaultTools: DependencyTools = {
  platform: process.platform,
  run: runCommand,
  canClone: (file, folder) => Effect.promise(() => probeClone(file, folder)),
};

const listModuleFolders = (root: string) =>
  runGit(root, [
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
    "-z",
  ]).pipe(
    Effect.map((listed) =>
      listed.stdout
        .split("\0")
        .map((path) => path.replace(/\/$/, ""))
        .filter((path) => NodePath.posix.basename(path) === "node_modules"),
    ),
  );

/**
 * Gives a new worktree its own packages: a copy-on-write clone of the main checkout's when the
 * lockfile matches, else an install. Never a link, which would let one worktree change another's.
 */
export const prepareDependencies = Effect.fn("dependencies.prepareDependencies")(function* (
  input: {
    readonly root: string;
    readonly worktreePath: string;
    readonly env: Readonly<Record<string, string>>;
    readonly install: "run" | "setup-script" | "disabled";
  },
  tools: DependencyTools = defaultTools,
) {
  const { root, worktreePath, install } = input;

  const seed = Effect.fn("dependencies.seed")(function* (group: DependencyGroup) {
    const folders = group.folders.filter((folder) =>
      NodeFS.existsSync(NodePath.join(worktreePath, NodePath.dirname(folder))),
    );
    if (folders.some((folder) => linksToAbsolutePath(NodePath.join(root, folder)))) return null;
    const lockfile = NodePath.join(root, group.directory, group.lockfile);
    if (!(yield* tools.canClone(lockfile, worktreePath))) return null;

    const targets = folders.map((folder) => NodePath.join(worktreePath, folder));
    const discard = Effect.promise(() =>
      Promise.all(
        targets.map((path) => NodeFS.promises.rm(path, { recursive: true, force: true })),
      ),
    );
    const clones = Effect.forEach(
      folders,
      (folder) => {
        const target = NodePath.join(worktreePath, folder);
        const command = cloneCommand(tools.platform, NodePath.join(root, folder), target);
        if (command === null) return Effect.succeed(false);
        return tools
          .run(command, { timeoutMs: CLONE_TIMEOUT_MS })
          .pipe(Effect.map((result) => result.exitCode === 0));
      },
      { concurrency: 4 },
    ).pipe(Effect.onInterrupt(() => discard));
    if ((yield* clones).every(Boolean)) return folders.length;
    yield* discard;
    return null;
  });

  const prepareGroup = Effect.fn("dependencies.prepareGroup")(function* (group: DependencyGroup) {
    const { directory } = group;
    const match = compareGroup(root, worktreePath, group);
    const hasOwn = group.folders.some((folder) =>
      NodeFS.existsSync(NodePath.join(worktreePath, folder)),
    );
    if (!match.hasLockfile || hasOwn) return [];
    if (match.sameLockfile) {
      const folders = yield* seed(group);
      if (folders !== null) return [{ kind: "seeded" as const, directory, folders }];
    }
    if (install !== "run") return [{ kind: "skipped" as const, directory, reason: install }];

    const runScripts = match.sameLockfile && match.sameConfig;
    const cwd = NodePath.join(worktreePath, directory);
    const argv = installCommand(group.lockfile, {
      isYarnBerry: isYarnBerryLockfile(NodePath.join(cwd, group.lockfile)),
      runScripts,
    });
    const command = argv.join(" ");
    const result = yield* worktreeSetupGate.run(
      tools.run(argv, {
        cwd,
        timeoutMs: INSTALL_TIMEOUT_MS,
        env: { ...input.env, FORCE_COLOR: "0", ...(runScripts ? {} : { YARN_IGNORE_PATH: "1" }) },
      }),
    );
    if (result.exitCode === 0) {
      return [{ kind: "installed" as const, directory, command, scriptsSkipped: !runScripts }];
    }
    const message = trimSetupOutput(commandFailure(result, `${command} failed`));
    return [{ kind: "failed" as const, directory, command, message }];
  });

  const groups = groupByLockfile(root, yield* listModuleFolders(root));
  const results = yield* Effect.forEach(groups, prepareGroup);
  return results.flat() satisfies ReadonlyArray<WorktreeDependencyResult>;
});
