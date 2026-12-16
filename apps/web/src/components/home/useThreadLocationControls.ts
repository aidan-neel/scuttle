import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { describeApiError } from "@scuttle/client-runtime";
import type {
  GitBranchInfo,
  Thread,
  ThreadRuntime,
  WorktreeHandoffInput,
  WorktreeInfo,
  WorktreeSetupResult,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "@/components/git/gitApi.ts";
import { isScratchProjectId } from "@/lib/scratchProjects.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import type { ComposerStatus } from "./ComposerBottomBar.tsx";
import type { HandoffRequest } from "./locationSwitcherModel.ts";
import { setupFailed } from "./WorktreeSetupNotice.tsx";

const EMPTY_BRANCHES: ReadonlyArray<GitBranchInfo> = [];

export type MoveToWorktreeInput = HandoffRequest;

export interface ThreadLocationControl {
  readonly thread: Thread;
  readonly running: boolean;
  readonly busy: boolean;
  readonly branches: ReadonlyArray<GitBranchInfo>;
  readonly onBranchChange: (branch: string) => void;
  readonly onWarm: () => void;
  readonly onMoveToWorktree: (input: MoveToWorktreeInput) => Promise<boolean>;
  readonly onRestoreWorktree: () => Promise<boolean>;
  readonly onAttachWorktree: (worktree: WorktreeInfo) => Promise<boolean>;
  readonly onSwitchToLocal: () => Promise<boolean>;
  readonly setupFailure: WorktreeSetupResult | null;
  readonly onDismissSetupFailure: () => void;
}

type BranchChangePlan = "skip" | "defer" | "checkout";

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
  const workspace = useWorkspaceTarget();
  const branches = useWorkspaceSelector(
    (s) => s.branchesByProject[thread.projectId] ?? EMPTY_BRANCHES,
  );
  const gitRepo = useWorkspaceSelector(
    (s) => s.projects.find((p) => p.id === thread.projectId)?.isGitRepo !== false,
  );
  const scratch = useWorkspaceSelector((s) => isScratchProjectId(s.projects, thread.projectId));
  const { loadBranches, loadThreadDetail, updateThread } = useWorkspaceActions();
  const [busy, setBusy] = useState<{ readonly threadId: string; readonly active: boolean }>({
    threadId: thread.id,
    active: false,
  });
  const [setupFailure, setSetupFailure] = useState<{
    readonly threadId: string;
    readonly setup: WorktreeSetupResult;
  } | null>(null);
  const [scopeThreadId, setScopeThreadId] = useState(thread.id);
  // The same view serves every thread, so a switch clears what belonged to the thread it left.
  if (scopeThreadId !== thread.id) {
    setScopeThreadId(thread.id);
    setBusy({ threadId: thread.id, active: false });
    setSetupFailure(null);
  }
  const taskRunning = busy.threadId === thread.id && busy.active;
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
    if (taskRunning || disabled) return false;
    onError(null);
    setBusy({ threadId: thread.id, active: true });
    const done = await task()
      .then(refresh)
      .then(
        () => true,
        (error: unknown) => {
          onError(describeApiError(error, fallback));
          return false;
        },
      );
    setBusy({ threadId: thread.id, active: false });
    return done;
  };

  const handleBranchChange = (nextBranch: string) => {
    const plan = planBranchChange(thread, nextBranch, taskRunning || disabled);
    if (plan === "skip") return;
    void runTask(
      plan === "defer"
        ? () => updateThread(thread.id, { branch: nextBranch })
        : () =>
            getGitApi(workspace).then((api) =>
              api.checkoutGit(
                { projectId: thread.projectId, threadId: thread.id },
                { branch: nextBranch },
              ),
            ),
      "Failed to switch branch.",
    );
  };

  const handoff = async (input: WorktreeHandoffInput) => {
    setSetupFailure(null);
    const api = await getPlatformApi(workspace);
    const result = await api.handoffThreadWorktree(thread.id, { ...input, runSetupScript: true });
    if (setupFailed(result.setup)) setSetupFailure({ threadId: thread.id, setup: result.setup });
  };

  const location: ThreadLocationControl = {
    thread,
    running,
    busy: taskRunning,
    branches,
    onBranchChange: handleBranchChange,
    onWarm: () => {
      if (gitRepo) void loadBranches(thread.projectId).catch(() => {});
    },
    onMoveToWorktree: (input) =>
      runTask(async () => {
        if (thread.runtime === "worktree") await onRuntimeUpdate("local");
        await handoff({
          ...(input.branch !== undefined && input.branch.length > 0
            ? { branch: input.branch }
            : {}),
          ...(input.baseRef === undefined ? {} : { baseRef: input.baseRef }),
          startFromOrigin: input.startFromOrigin,
        });
      }, "Could not move this thread to a new worktree."),
    onRestoreWorktree: () =>
      runTask(() => handoff({ restore: true }), "Could not recreate this thread's worktree."),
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
    gitRepo,
    scratch,
    location,
  };
}
