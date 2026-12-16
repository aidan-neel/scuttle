import {
  type EnvironmentBinding,
  environmentLabel,
  type Project,
  type Thread,
  type ThreadRuntime,
} from "@scuttle/contracts";

export type EnvironmentMovePlan =
  | {
      readonly kind: "move";
      readonly from: EnvironmentBinding | null;
      readonly to: EnvironmentBinding | null;
      readonly fromCwd: string;
      readonly toCwd: string;
      readonly runtime: ThreadRuntime;
    }
  | {
      readonly kind: "rejected";
      readonly reason: "conflict" | "invalid";
      readonly detail: string;
    };

const sameEnvironment = (a: EnvironmentBinding | null, b: EnvironmentBinding | null): boolean =>
  (a?.id ?? null) === (b?.id ?? null);

const localCwdCandidate = (
  thread: Thread,
  project: Project,
  isLocalDirectory: (path: string) => boolean,
): string | null => {
  if (
    thread.remoteThreadId !== undefined &&
    thread.worktreePath &&
    isLocalDirectory(thread.worktreePath)
  )
    return thread.worktreePath;
  if (thread.remoteThreadId === undefined && isLocalDirectory(thread.cwd)) return thread.cwd;
  if (project.environment === undefined && isLocalDirectory(project.path)) return project.path;

  return null;
};

/** Decides where a thread lands on another machine, or why it can't move there. */
export const planEnvironmentMove = (input: {
  readonly thread: Thread;
  readonly project: Project;
  readonly target: EnvironmentBinding | null;
  readonly requestedCwd: string | undefined;
  readonly isRunning: boolean;
  readonly finishMove?: boolean | undefined;
  readonly isLocalDirectory: (path: string) => boolean;
  readonly expandLocalPath: (path: string) => string;
}): EnvironmentMovePlan => {
  const { thread, project, target, requestedCwd } = input;
  const from = thread.environment ?? null;
  if (input.isRunning) {
    return {
      kind: "rejected",
      reason: "conflict",
      detail: "Stop the running turn before moving this thread to another machine.",
    };
  }
  const finishing = input.finishMove && target !== null && thread.remoteThreadId === undefined;
  if (sameEnvironment(from, target) && !finishing) {
    return {
      kind: "rejected",
      reason: "conflict",
      detail: `This thread already runs on ${environmentLabel(target)}.`,
    };
  }

  if (target !== null) {
    const toCwd = requestedCwd ?? thread.cwd;
    return { kind: "move", from, to: target, fromCwd: thread.cwd, toCwd, runtime: "local" };
  }

  const toCwd =
    requestedCwd === undefined
      ? localCwdCandidate(thread, project, input.isLocalDirectory)
      : input.expandLocalPath(requestedCwd);
  if (toCwd === null || !input.isLocalDirectory(toCwd)) {
    return {
      kind: "rejected",
      reason: "invalid",
      detail: `Choose a folder on This machine: ${toCwd ?? thread.cwd} doesn't exist here.`,
    };
  }

  const keepsWorktree = thread.worktreePath !== undefined && toCwd === thread.worktreePath;
  return {
    kind: "move",
    from,
    to: null,
    fromCwd: thread.cwd,
    toCwd,
    runtime: keepsWorktree ? "worktree" : "local",
  };
};

export const environmentHandoffFocus = (plan: Extract<EnvironmentMovePlan, { kind: "move" }>) =>
  `Moving this conversation from ${environmentLabel(plan.from)} to ${environmentLabel(plan.to)}. Keep what the next session on ${environmentLabel(plan.to)} needs to continue the work.`;

/** The note that opens the next session, ahead of the conversation summary. */
export const formatEnvironmentHandoffNote = (
  plan: Extract<EnvironmentMovePlan, { kind: "move" }>,
  summary: string,
): string => {
  const from = environmentLabel(plan.from);
  const to = environmentLabel(plan.to);
  const note = [
    "# Environment handoff",
    `From: ${from}, ${plan.fromCwd}`,
    `To: ${to}, ${plan.toCwd}`,
    `This session continues on ${to}. Files, processes, and uncommitted changes from ${from} are only here if they were pushed or copied, so check the workspace before relying on them.`,
  ].join("\n");

  return summary.trim().length > 0 ? `${note}\n\n${summary.trim()}` : note;
};
