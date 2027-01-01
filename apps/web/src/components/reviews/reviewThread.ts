import type { ReviewSummary, Thread } from "@scuttle/contracts";

/** Another machine's threads name its folders and projects, which this server cannot look up. */
export const worktreeThreads = (threads: ReadonlyArray<Thread>): ReadonlyArray<Thread> =>
  threads.filter(
    (thread) =>
      thread.runtime === "worktree" &&
      thread.environment === undefined &&
      thread.archivedAt === undefined,
  );

export const worktreeFolder = (thread: Thread): string => thread.worktreePath ?? thread.cwd;

const headBranch = ({ target }: ReviewSummary): string | null => {
  switch (target.kind) {
    case "pull_request":
      return target.headBranch;
    case "branch":
      return target.headRef;
    case "uncommitted":
      return null;
  }
};

/** The thread that wrote the reviewed code. Only a worktree thread owns its branch. */
export const reviewThread = (
  threads: ReadonlyArray<Thread>,
  review: ReviewSummary,
): Thread | null => {
  const owned = worktreeThreads(threads);
  const branch = headBranch(review);
  return (
    owned.find((thread) => worktreeFolder(thread) === review.worktreePath) ??
    owned.find((thread) => thread.projectId === review.projectId && thread.branch === branch) ??
    null
  );
};
