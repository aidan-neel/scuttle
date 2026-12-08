import type { CreateThreadInput, Project, WorktreeInfo } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { linkedWorktrees } from "./locationSwitcherModel.ts";

export type CheckoutChoice =
  | { readonly kind: "local" }
  | { readonly kind: "existing-worktree"; readonly path: string }
  | {
      readonly kind: "new-worktree";
      readonly name: string | null;
      readonly startFromOrigin: boolean | null;
    };

export type CheckoutMode = CheckoutChoice["kind"];

const NEW_WORKTREE: CheckoutChoice = { kind: "new-worktree", name: null, startFromOrigin: null };

export const defaultCheckoutChoice = (project: Pick<Project, "isGitRepo"> | null): CheckoutChoice =>
  project?.isGitRepo === true ? NEW_WORKTREE : { kind: "local" };

type CheckoutFields = Pick<CreateThreadInput, "runtime" | "branch"> &
  Partial<Pick<CreateThreadInput, "worktreePath" | "worktreeBranch" | "startFromOrigin">>;

export const checkoutCreateFields = (
  choice: CheckoutChoice,
  branch: string,
  worktree: WorktreeInfo | null,
): CheckoutFields => {
  if (choice.kind === "local") return { runtime: "local", branch };
  if (choice.kind === "existing-worktree" && worktree !== null) {
    return { runtime: "worktree", branch: worktree.branch ?? branch, worktreePath: worktree.path };
  }
  if (choice.kind === "existing-worktree") return { runtime: "worktree", branch };

  return {
    runtime: "worktree",
    branch,
    ...(choice.name === null ? {} : { worktreeBranch: choice.name }),
    ...(choice.startFromOrigin === null ? {} : { startFromOrigin: choice.startFromOrigin }),
  };
};

export function useNewThreadCheckout(project: Project | null) {
  const projectId = project?.id ?? null;
  const gitRepo = project?.isGitRepo === true;
  const [chosen, setChosen] = useState<{
    readonly projectId: string | null;
    readonly choice: CheckoutChoice;
  } | null>(null);
  const [worktrees, setWorktrees] = useState<{
    readonly projectId: string;
    readonly list: ReadonlyArray<WorktreeInfo>;
  } | null>(null);
  const [reloads, setReloads] = useState(0);
  const choice =
    chosen !== null && chosen.projectId === projectId
      ? chosen.choice
      : defaultCheckoutChoice(project);

  useEffect(() => {
    if (!gitRepo || projectId === null) return;
    let active = true;
    void getPlatformApi()
      .then((api) => api.listProjectWorktrees(projectId))
      .then(
        (list) => {
          if (active) setWorktrees({ projectId, list: linkedWorktrees(list) });
        },
        () => {
          if (active) setWorktrees({ projectId, list: [] });
        },
      );
    return () => {
      active = false;
    };
  }, [gitRepo, projectId, reloads]);

  const options = worktrees !== null && worktrees.projectId === projectId ? worktrees.list : [];
  const worktree =
    choice.kind === "existing-worktree"
      ? (options.find((entry) => entry.path === choice.path) ?? null)
      : null;

  return {
    choice,
    choose: (next: CheckoutChoice) => setChosen({ projectId, choice: next }),
    worktrees: options,
    loadingWorktrees: gitRepo && (worktrees === null || worktrees.projectId !== projectId),
    reloadWorktrees: () => setReloads((count) => count + 1),
    worktree,
    fields: (branch: string) => checkoutCreateFields(choice, branch, worktree),
  };
}

export type NewThreadCheckoutState = ReturnType<typeof useNewThreadCheckout>;
