import { describeApiError } from "@scuttle/client-runtime";
import type {
  GitBranchInfo,
  Thread,
  ThreadRuntime,
  WorktreeInfo,
  WorktreeSetupResult,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "@/components/git/gitApi.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import type { ComposerStatus } from "./ComposerBottomBar.tsx";
import { setupFailed } from "./WorktreeSetupNotice.tsx";

const EMPTY_BRANCHES: ReadonlyArray<GitBranchInfo> = [];

export interface MoveToWorktreeInput {
  readonly branch?: string;
  readonly startFromOrigin: boolean;
}

export interface ThreadLocationControl {
  readonly thread: Thread;
  readonly running: boolean;
  readonly busy: boolean;
  readonly onMoveToWorktree: (input: MoveToWorktreeInput) => Promise<boolean>;
  readonly onAttachWorktree: (worktree: WorktreeInfo) => Promise<boolean>;
  readonly onSwitchToLocal: () => Promise<boolean>;
  readonly setupFailure: WorktreeSetupResult | null;
  readonly onDismissSetupFailure: () => void;
}

export type BranchChangePlan = "skip" | "defer" | "checkout";

export const planBranchChange = (
  thread: Pick<Thread, "branch" | "status">,
  nextBranch: string,
  blocked: boolean,
): BranchChangePlan => {
  if (nextBranch === thread.branch || blocked) return "skip";
  return thread.status.kind === "running" ? "defer" : "checkout";
};

interface UseThreadLocationOptions {
  readonly thread: Thread;
  readonly disabled: boolean;
  readonly onRuntimeUpdate: (runtime: ThreadRuntime) => Promise<unknown>;
  readonly onError: (message: string | null) => void;
}

export function useThreadLocationControls({
  thread,
  disabled,
  onRuntimeUpdate,
  onError,
}: UseThreadLocationOptions): ComposerStatus {
  const branches = useWorkspaceSelector(
    (s) => s.branchesByProject[thread.projectId] ?? EMPTY_BRANCHES,
  );
  const gitRepo = useWorkspaceSelector(
    (s) => s.projects.find((p) => p.id === thread.projectId)?.isGitRepo !== false,
  );
  const { loadBranches, loadThreadDetail, updateThread } = useWorkspaceActions();
  const [busy, setBusy] = useState(false);
  const [setupFailure, setSetupFailure] = useState<{
    readonly threadId: string;
    readonly setup: WorktreeSetupResult;
  } | null>(null);
  const running = thread.status.kind === "running";

  useEffect(() => {
    if (gitRepo) void loadBranches(thread.projectId).catch(() => {});
  }, [thread.projectId, gitRepo, loadBranches]);

  const refresh = () =>
    Promise.all([
      loadThreadDetail(thread.id, { force: true }),
      gitRepo ? loadBranches(thread.projectId, { force: true }) : undefined,
    ]);

  const runTask = async (task: () => Promise<unknown>, fallback: string): Promise<boolean> => {
    if (busy || disabled) return false;
    onError(null);
    setBusy(true);
    try {
      await task();
      await refresh();
      return true;
    } catch (error) {
      onError(describeApiError(error, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleRuntimeChange = (nextRuntime: ThreadRuntime) => {
    if (nextRuntime === thread.runtime) return;
    void runTask(() => onRuntimeUpdate(nextRuntime), "Failed to switch runtime.");
  };

  const handleBranchChange = (nextBranch: string) => {
    const plan = planBranchChange(thread, nextBranch, busy || disabled);
    if (plan === "skip") return;
    void runTask(
      plan === "defer"
        ? () => updateThread(thread.id, { branch: nextBranch })
        : () =>
            getGitApi().then((api) =>
              api.checkoutGit(
                { projectId: thread.projectId, threadId: thread.id },
                { branch: nextBranch },
              ),
            ),
      "Failed to switch branch.",
    );
  };

  const location: ThreadLocationControl = {
    thread,
    running,
    busy,
    onMoveToWorktree: (input) =>
      runTask(async () => {
        setSetupFailure(null);
        const api = await getPlatformApi();
        const result = await api.handoffThreadWorktree(thread.id, {
          ...(input.branch !== undefined && input.branch.length > 0
            ? { branch: input.branch }
            : {}),
          startFromOrigin: input.startFromOrigin,
          runSetupScript: true,
        });
        if (setupFailed(result.setup))
          setSetupFailure({ threadId: thread.id, setup: result.setup });
      }, "Could not move this thread to a new worktree."),
    onAttachWorktree: (worktree) =>
      runTask(
        () =>
          updateThread(thread.id, {
            runtime: "worktree",
            worktreePath: worktree.path,
            ...(worktree.branch !== null ? { branch: worktree.branch } : {}),
          }),
        "Could not attach that worktree.",
      ),
    onSwitchToLocal: () => runTask(() => onRuntimeUpdate("local"), "Failed to switch to local."),
    setupFailure: setupFailure?.threadId === thread.id ? setupFailure.setup : null,
    onDismissSetupFailure: () => setSetupFailure(null),
  };

  return {
    runtime: thread.runtime,
    branch: thread.branch,
    branches,
    busy,
    disabled,
    gitRepo,
    onRuntimeChange: handleRuntimeChange,
    onBranchChange: handleBranchChange,
    location,
  };
}
