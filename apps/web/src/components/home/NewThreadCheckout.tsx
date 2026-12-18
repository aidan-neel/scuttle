import { resourceValue } from "@scuttle/client-runtime";
import type { CreateThreadInput, Project, WorktreeInfo } from "@scuttle/contracts";
import { useState } from "react";
import { useDeferredReady } from "@/components/ui/useDeferredReady.ts";
import { useResource } from "@/lib/resourceCache.ts";
import { useWorktreeResources } from "@/lib/worktreeResources.ts";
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
  const { projectWorktreesCache } = useWorktreeResources();
  const projectId = project?.id ?? null;
  const gitRepo = project?.isGitRepo === true;
  const [chosen, setChosen] = useState<{
    readonly projectId: string | null;
    readonly choice: CheckoutChoice;
  } | null>(null);
  const choice =
    chosen !== null && chosen.projectId === projectId
      ? chosen.choice
      : defaultCheckoutChoice(project);
  const worktreesReady = useDeferredReady(gitRepo);
  const listed = useResource(projectWorktreesCache, gitRepo ? projectId : null, {
    enabled: worktreesReady,
    staleMs: 30_000,
  });
  const loaded = resourceValue(listed);
  const options = loaded === undefined ? [] : linkedWorktrees(loaded);

  const worktree =
    choice.kind === "existing-worktree"
      ? (options.find((entry) => entry.path === choice.path) ?? null)
      : null;

  return {
    choice,
    choose: (next: CheckoutChoice) => setChosen({ projectId, choice: next }),
    worktrees: options,
    loadingWorktrees: gitRepo && worktreesReady && loaded === undefined && listed.kind !== "failed",
    refreshWorktrees: () => {
      if (projectId !== null) projectWorktreesCache.refresh(projectId);
    },
    reloadWorktrees: () => {
      if (projectId === null) return;
      projectWorktreesCache.invalidate(projectId);
      projectWorktreesCache.refresh(projectId);
    },
    worktree,
    fields: (branch: string) => checkoutCreateFields(choice, branch, worktree),
  };
}

export type NewThreadCheckoutState = ReturnType<typeof useNewThreadCheckout>;
