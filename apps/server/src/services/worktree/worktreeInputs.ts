import type { Project, WorktreeSetupResult } from "@scuttle/contracts";

export interface ProvisionWorktreeInput {
  readonly project: Project;
  readonly baseBranch: string;
  readonly titleHint: string;
  readonly threadId: string;
  readonly branch?: string | undefined;
  readonly baseRef?: string | undefined;
  readonly startFromOrigin?: boolean | undefined;
  readonly carryChanges?: boolean;
  readonly runSetupScript?: boolean;
}

export interface ProvisionedWorktree {
  readonly worktreePath: string;
  readonly branch: string;
  readonly startedFromOrigin: boolean;
  readonly carriedChanges: boolean;
  readonly setup?: WorktreeSetupResult;
}

export interface RestoreWorktreeInput {
  readonly project: Project;
  readonly worktreePath: string;
  readonly branch: string;
  readonly runSetupScript: boolean;
}

export type RestoreTarget = Pick<RestoreWorktreeInput, "worktreePath" | "branch">;

export interface AttachedWorktree {
  readonly path: string;
  readonly branch: string;
}
