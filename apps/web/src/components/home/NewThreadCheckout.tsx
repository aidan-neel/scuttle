import type { CreateThreadInput, Project, WorktreeInfo } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { attachableWorktrees } from "./WorktreeLocationViews.tsx";

export type CheckoutMode = "new-worktree" | "existing-worktree" | "local";

export const defaultCheckoutMode = (project: Pick<Project, "isGitRepo"> | null): CheckoutMode =>
  project?.isGitRepo === true ? "new-worktree" : "local";

type CheckoutFields = Pick<CreateThreadInput, "runtime" | "branch"> &
  Partial<Pick<CreateThreadInput, "worktreePath">>;

export const checkoutCreateFields = (
  mode: CheckoutMode,
  branch: string,
  worktree: WorktreeInfo | null,
): CheckoutFields => {
  if (mode === "local") return { runtime: "local", branch };
  if (mode === "existing-worktree" && worktree !== null) {
    return { runtime: "worktree", branch: worktree.branch ?? branch, worktreePath: worktree.path };
  }
  return { runtime: "worktree", branch };
};

export function useNewThreadCheckout(project: Project | null) {
  const projectId = project?.id ?? null;
  const [choice, setChoice] = useState<{
    readonly projectId: string | null;
    readonly mode: CheckoutMode;
  } | null>(null);
  const [worktrees, setWorktrees] = useState<{
    readonly projectId: string;
    readonly list: ReadonlyArray<WorktreeInfo>;
  } | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const mode =
    choice !== null && choice.projectId === projectId ? choice.mode : defaultCheckoutMode(project);
  const wantsWorktrees = mode === "existing-worktree" && projectId !== null;

  useEffect(() => {
    if (!wantsWorktrees || projectId === null) return;
    let active = true;
    void getPlatformApi()
      .then((api) => api.listProjectWorktrees(projectId))
      .then(
        (list) => {
          if (active) setWorktrees({ projectId, list: attachableWorktrees(list, null) });
        },
        () => {
          if (active) setWorktrees({ projectId, list: [] });
        },
      );
    return () => {
      active = false;
    };
  }, [wantsWorktrees, projectId]);

  const options = worktrees !== null && worktrees.projectId === projectId ? worktrees.list : [];
  const worktree = options.find((entry) => entry.path === selectedPath) ?? options[0] ?? null;

  return {
    mode,
    setMode: (next: CheckoutMode) => setChoice({ projectId, mode: next }),
    worktrees: options,
    loadingWorktrees: wantsWorktrees && (worktrees === null || worktrees.projectId !== projectId),
    worktree,
    setWorktreePath: setSelectedPath,
    fields: (branch: string) => checkoutCreateFields(mode, branch, worktree),
  };
}

export type NewThreadCheckoutState = ReturnType<typeof useNewThreadCheckout>;
