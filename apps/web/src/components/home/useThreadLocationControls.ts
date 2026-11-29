import { describeApiError } from "@scuttle/client-runtime";
import type { GitBranchInfo, Thread, ThreadRuntime } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "@/components/git/gitApi.ts";
import { effectiveThreadSettings } from "@/lib/threadSettings.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { ComposerStatus } from "./ComposerBottomBar.tsx";

const EMPTY_BRANCHES: ReadonlyArray<GitBranchInfo> = [];

interface UseThreadLocationOptions {
  readonly thread: Thread;
  readonly running: boolean;
  readonly onRuntimeUpdate: (runtime: ThreadRuntime) => Promise<unknown>;
  readonly onError: (message: string | null) => void;
}

export function useThreadLocationControls({
  thread,
  running,
  onRuntimeUpdate,
  onError,
}: UseThreadLocationOptions): ComposerStatus {
  const branches = useWorkspaceSelector(
    (s) => s.branchesByProject[thread.projectId] ?? EMPTY_BRANCHES,
  );
  const { loadBranches, loadThreadDetail } = useWorkspaceActions();
  const [busy, setBusy] = useState(false);
  const effective = effectiveThreadSettings(thread);

  useEffect(() => {
    void loadBranches(thread.projectId).catch(() => {});
  }, [thread.projectId, loadBranches]);

  const handleRuntimeChange = (nextRuntime: ThreadRuntime) => {
    if (nextRuntime === effective.runtime || busy) return;
    onError(null);
    setBusy(true);
    void onRuntimeUpdate(nextRuntime)
      .then(() =>
        Promise.all([
          loadThreadDetail(thread.id, { force: true }),
          loadBranches(thread.projectId, { force: true }),
        ]),
      )
      .catch((error: unknown) => {
        onError(describeApiError(error, "Failed to switch runtime."));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleBranchChange = (nextBranch: string) => {
    if (nextBranch === thread.branch || busy || running) return;
    onError(null);
    setBusy(true);
    void getGitApi()
      .then((api) =>
        api.checkoutGit(
          { projectId: thread.projectId, threadId: thread.id },
          { branch: nextBranch },
        ),
      )
      .then(() =>
        Promise.all([
          loadThreadDetail(thread.id, { force: true }),
          loadBranches(thread.projectId, { force: true }),
        ]),
      )
      .catch((error: unknown) => {
        onError(describeApiError(error, "Failed to switch branch."));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return {
    runtime: effective.runtime,
    branch: thread.branch,
    branches,
    busy,
    branchLocked: running,
    pendingNote: effective.pendingNote,
    onRuntimeChange: handleRuntimeChange,
    onBranchChange: handleBranchChange,
  };
}
