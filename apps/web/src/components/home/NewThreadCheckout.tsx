import {
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
} from "@mynaui/icons-react";
import type { CreateThreadInput, GitBranchInfo, Project, WorktreeInfo } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { worktreeLabel } from "@/lib/worktreeLabel.ts";
import {
  BranchPicker,
  TRAY_ICON_CHIP,
  TRAY_ICON_LABEL,
  TRAY_YIELDS_FIRST,
  TRAY_YIELDS_NEXT,
} from "./ComposerContextBar.tsx";
import { attachableWorktrees } from "./WorktreeLocationViews.tsx";

type CheckoutMode = "new-worktree" | "existing-worktree" | "local";

const CHECKOUT_MODES = [
  { value: "new-worktree", label: "New worktree", icon: <Icon icon={GitBranchIcon} /> },
  { value: "existing-worktree", label: "Existing worktree", icon: <Icon icon={FolderIcon} /> },
  { value: "local", label: "Local checkout", icon: <Icon icon={MonitorIcon} /> },
] as const satisfies ReadonlyArray<{ value: CheckoutMode; label: string; icon: unknown }>;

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

type NewThreadCheckoutState = ReturnType<typeof useNewThreadCheckout>;

export function NewThreadCheckoutControls({
  checkout,
  branches,
  branch,
  onBranchChange,
}: {
  readonly checkout: NewThreadCheckoutState;
  readonly branches: ReadonlyArray<GitBranchInfo>;
  readonly branch: string | undefined;
  readonly onBranchChange: (branch: string) => void;
}) {
  const { mode } = checkout;
  return (
    <>
      <Picker
        label="Checkout"
        variant="ghost"
        side="top"
        value={mode}
        options={CHECKOUT_MODES}
        onValueChange={checkout.setMode}
        className={cn(TRAY_YIELDS_NEXT, TRAY_ICON_CHIP)}
        labelClassName={TRAY_ICON_LABEL}
      />
      {mode === "existing-worktree" ? (
        checkout.worktrees.length > 0 && checkout.worktree !== null ? (
          <Picker
            label="Worktree"
            variant="ghost"
            side="top"
            value={checkout.worktree.path}
            options={checkout.worktrees.map((entry) => ({
              value: entry.path,
              label: entry.branch ?? worktreeLabel(entry.path),
              icon: <Icon icon={GitBranchIcon} />,
            }))}
            onValueChange={checkout.setWorktreePath}
            className={cn("max-w-[min(18rem,45vw)]", TRAY_YIELDS_FIRST)}
          />
        ) : (
          <span className="min-w-0 shrink-[1e12] truncate px-1.5 text-label leading-6 text-fg-faint">
            {checkout.loadingWorktrees ? "Loading worktrees…" : "No other worktrees"}
          </span>
        )
      ) : (
        branch !== undefined && (
          <BranchPicker
            side="top"
            align="start"
            branches={branches}
            value={branch}
            onValueChange={onBranchChange}
            className={cn("max-w-[min(22rem,45vw)]", TRAY_YIELDS_FIRST)}
          />
        )
      )}
    </>
  );
}
