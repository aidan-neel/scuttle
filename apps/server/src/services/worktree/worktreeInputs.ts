import type { ThreadId, ProjectId } from "@scuttle/shared/ids";
import type * as Effect from "effect/Effect";
import type { ChangedFile } from "./gitWorktree.ts";
import type { WorktreeServiceError } from "./worktreeError.ts";
import type {
  Project,
  WorktreeSetupResult,
  RemoveWorktreeInput,
  UpdateWorktreeSettingsInput,
  WorktreeInfo,
  WorktreeSettings,
  CleanupWorktreesInput,
  CleanupWorktreesResult,
  ImportConductorInput,
  StaleWorktree,
  WorktreeDiskReport,
  WorktreeIsolation,
  WorktreeOverlapReport,
  WorktreeProjectConfig,
  WorktreeSlot,
} from "@scuttle/contracts";

export interface PlannedLocation {
  readonly threadId: ThreadId;
  readonly worktreePath: string;
  readonly branch: string;
}

export interface ProvisionWorktreeInput {
  readonly project: Project;
  readonly baseBranch: string;
  /** Someone asked for `baseBranch` by name, so no other branch may stand in for it. */
  readonly requireBase?: boolean | undefined;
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
  readonly isolation: WorktreeIsolation;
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

export interface WorktreePlan {
  readonly worktreePath: string;
  readonly branch: string;
  readonly checkout: Effect.Effect<ProvisionedWorktree, WorktreeServiceError>;
}

type ProjectCall<A, Rest extends ReadonlyArray<unknown> = []> = (
  projectId: ProjectId,
  ...rest: Rest
) => Effect.Effect<A, WorktreeServiceError>;

export interface WorktreeFleetShape {
  readonly projectSlots: ProjectCall<ReadonlyArray<WorktreeSlot>>;
  readonly diskUsage: ProjectCall<WorktreeDiskReport>;
  readonly staleWorktrees: ProjectCall<ReadonlyArray<StaleWorktree>, [idleDays?: number]>;
  /** Removes stale worktrees, rechecking each one first. It never forces a removal. */
  readonly cleanupWorktrees: ProjectCall<CleanupWorktreesResult, [input: CleanupWorktreesInput]>;
  readonly overlaps: ProjectCall<WorktreeOverlapReport>;
  readonly projectConfig: ProjectCall<WorktreeProjectConfig>;
  /** Saves the repository's Conductor scripts to the project, which is what lets them run. */
  readonly importConductor: ProjectCall<WorktreeProjectConfig, [input: ImportConductorInput]>;
}

export interface WorktreeServiceShape extends WorktreeFleetShape {
  readonly slotFor: (path: string) => WorktreeSlot | null;
  readonly planWorker: (
    input: ProvisionWorktreeInput,
  ) => Effect.Effect<WorktreePlan | null, WorktreeServiceError>;
  /** Fails when a branch someone asked for by name exists neither locally nor on its remote. */
  readonly checkBase: (
    project: Project,
    branch: string,
  ) => Effect.Effect<void, WorktreeServiceError>;
  readonly getSettings: () => Effect.Effect<WorktreeSettings>;
  readonly updateSettings: (
    input: UpdateWorktreeSettingsInput,
  ) => Effect.Effect<WorktreeSettings, WorktreeServiceError>;
  readonly provision: (
    input: ProvisionWorktreeInput,
  ) => Effect.Effect<ProvisionedWorktree, WorktreeServiceError>;
  /** Recreates a missing Scuttle-managed worktree at its old path on its old branch. */
  readonly restore: (
    input: RestoreWorktreeInput,
  ) => Effect.Effect<ProvisionedWorktree, WorktreeServiceError>;
  readonly restorable: (
    project: Project,
    worktreePath: string,
    branch: string,
  ) => Effect.Effect<boolean>;
  readonly resolveAttached: (
    project: Project,
    path: string,
  ) => Effect.Effect<AttachedWorktree, WorktreeServiceError>;
  readonly listProjectWorktrees: (
    projectId: ProjectId,
  ) => Effect.Effect<ReadonlyArray<WorktreeInfo>, WorktreeServiceError>;
  readonly removeProjectWorktree: (
    projectId: ProjectId,
    input: RemoveWorktreeInput,
  ) => Effect.Effect<void, WorktreeServiceError>;
  readonly ownedByThread: (worktreePath: string, threadId: string) => boolean;
  readonly release: (
    projectPath: string,
    worktreePath: string,
    threadId: string,
    options: { readonly discardChanges: boolean },
  ) => Effect.Effect<void>;
  readonly localChanges: (cwd: string) => Effect.Effect<ReadonlyArray<ChangedFile>>;
  readonly describeHead: (cwd: string, baseBranch: string) => Effect.Effect<string | undefined>;
  readonly changedFiles: (cwd: string) => Effect.Effect<ReadonlyArray<string>>;
  /** The setup result of a worktree this server provisioned, while it exists. */
  readonly setupResult: (worktreePath: string) => WorktreeSetupResult | undefined;
}
