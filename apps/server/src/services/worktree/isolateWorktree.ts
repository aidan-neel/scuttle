import type { Database } from "bun:sqlite";
import type { Project, WorktreeIsolation } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { prepareDependencies } from "./dependencies.ts";
import { copyIncludedFiles } from "./includeFiles.ts";
import { allocateSlot } from "./slotStore.ts";
import { readScriptEnv } from "./worktreeHooks.ts";

/** Gives a new checkout its own slot, env files and packages, before its setup script runs. */
export const isolateWorktree = Effect.fn("isolateWorktree")(function* (
  db: Database,
  input: {
    readonly root: string;
    readonly project: Project;
    readonly worktreePath: string;
    readonly install: "run" | "setup-script" | "disabled";
  },
) {
  const { root, project, worktreePath, install } = input;
  const slot = allocateSlot(db, {
    path: worktreePath,
    projectId: project.id,
    rootPath: project.path,
  });
  if (slot === null) yield* Effect.logWarning("No worktree slot is free", { worktreePath });
  const files = yield* copyIncludedFiles({ root, worktreePath, slot });
  const dependencies = yield* prepareDependencies({
    root,
    worktreePath,
    install,
    env: readScriptEnv(db, worktreePath, project.defaultBranch),
  });
  for (const result of dependencies) {
    if (result.kind !== "failed") continue;
    yield* Effect.logWarning("Could not install packages in a worktree", {
      worktreePath,
      directory: result.directory,
      command: result.command,
    });
  }
  return { slot, files, dependencies } satisfies WorktreeIsolation;
});
