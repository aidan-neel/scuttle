import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import { type Project, WorktreeHooks } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describeSetupFailure, isLockedGitDir, readGitDir, runSetupScript } from "./gitWorktree.ts";
import { conductorEnv, readSlot, slotEnv } from "./slotStore.ts";

const HooksJson = Schema.fromJsonString(WorktreeHooks);
const decodeHooks = Schema.decodeUnknownOption(HooksJson);
const encodeHooks = Schema.encodeSync(HooksJson);

const NO_HOOKS: WorktreeHooks = { run: null, runMode: "concurrent", archive: null };

export const readHooks = (db: Database, projectId: string): WorktreeHooks => {
  const row = db
    .query<{ readonly hooks_json: string }, [string]>(
      "SELECT hooks_json FROM project_worktree_hooks WHERE project_id = ?",
    )
    .get(projectId);
  return row === null ? NO_HOOKS : Option.getOrElse(decodeHooks(row.hooks_json), () => NO_HOOKS);
};

export const writeHooks = (db: Database, projectId: string, hooks: WorktreeHooks): void => {
  db.query(
    `INSERT INTO project_worktree_hooks (project_id, hooks_json) VALUES (?, ?)
     ON CONFLICT(project_id) DO UPDATE SET hooks_json = excluded.hooks_json`,
  ).run(projectId, encodeHooks(hooks));
};

/** The variables a worktree's scripts see. */
export const readScriptEnv = (
  db: Database,
  worktreePath: string,
  defaultBranch: string,
): Readonly<Record<string, string>> => {
  const slot = readSlot(db, worktreePath);
  return slot === null ? {} : { ...slotEnv(slot), ...conductorEnv(slot, defaultBranch) };
};

/** Runs the project's archive script before its worktree goes. A failure never keeps the worktree. */
export const runArchiveHook = Effect.fn("worktreeHooks.runArchiveHook")(function* (
  db: Database,
  project: Pick<Project, "id" | "path" | "defaultBranch">,
  worktreePath: string,
) {
  const script = readHooks(db, project.id).archive;
  if (script === null || !NodeFS.existsSync(worktreePath)) return;
  // Git will refuse to remove a locked worktree, so it must keep what the script would clean up.
  const gitDir = yield* readGitDir(worktreePath);
  if (gitDir === null || isLockedGitDir(gitDir)) return;
  const result = yield* runSetupScript({
    projectRoot: project.path,
    worktreePath,
    script,
    env: readScriptEnv(db, worktreePath, project.defaultBranch),
  });
  if (describeSetupFailure(result) === null) return;
  yield* Effect.logWarning("The worktree archive script failed", {
    worktreePath,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
  });
});
