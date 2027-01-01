import type { WorktreeInfo } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { refExists } from "./gitWorktree.ts";
import { resolveRequestedStart, resolveStartPoint } from "./startPoint.ts";
import { conflict, invalid, type WorktreeServiceError } from "./worktreeError.ts";
import type { ProvisionWorktreeInput } from "./worktreeInputs.ts";
import { describeBranchConflict, findBranchConflict } from "./worktreeNames.ts";

export const requireNewBranch = Effect.fn("worktreePlanning.requireNewBranch")(function* (
  branch: string,
  localBranches: ReadonlyArray<string>,
  worktrees: Effect.Effect<ReadonlyArray<WorktreeInfo>, WorktreeServiceError>,
) {
  const taken = findBranchConflict(localBranches, branch);
  if (taken === null) return;
  const holder = (yield* worktrees).find((wt) => wt.branch === taken);
  return yield* conflict(describeBranchConflict(branch, taken, holder?.path));
});

export const resolveStart = Effect.fn("worktreePlanning.resolveStart")(function* (
  root: string,
  input: ProvisionWorktreeInput,
  startFromOriginDefault: boolean,
) {
  if (input.carryChanges) return { ref: "HEAD", fromOrigin: false };
  if (input.baseRef === undefined && input.requireBase) {
    return yield* resolveRequestedStart({
      repoRoot: root,
      branch: input.baseBranch,
      startFromOrigin: input.startFromOrigin ?? startFromOriginDefault,
    }).pipe(Effect.mapError((error) => invalid(error.message)));
  }
  if (input.baseRef === undefined) {
    return yield* resolveStartPoint({
      repoRoot: root,
      baseBranch: input.baseBranch,
      startFromOrigin: input.startFromOrigin ?? startFromOriginDefault,
    });
  }
  if (!(yield* refExists(root, input.baseRef))) {
    return yield* invalid(
      `Base ref "${input.baseRef}" was not found in ${input.project.name}. Fetch it or pick another base.`,
    );
  }
  return { ref: input.baseRef, fromOrigin: false };
});
