import {
  ChevronLeft as ChevronLeftIcon,
  GitBranch as GitBranchIcon,
  Trash as TrashIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { WorktreeInfo } from "@scuttle/contracts";
import { useLayoutEffect, useRef, useState } from "react";
import { GitInput } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { worktreeLabel } from "@/lib/worktreeLabel.ts";
import type { MoveToWorktreeInput } from "./useThreadLocationControls.ts";

export const ACTION_CLASS =
  "flex h-8 w-full cursor-pointer items-center gap-2 rounded-row px-2 text-left text-label text-fg outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:bg-(--wash) disabled:pointer-events-none disabled:opacity-40";

// The positioner keeps zero height and the popup hangs from its bottom edge, so a popup that opens
// upward grows and shrinks from the top without waiting for the positioner to recompute `top`.
// A popup hanging upward can't flip below its trigger, and its `origin-bottom-left` assumes the
// start-aligned top side, so collision avoidance only shifts it sideways.
export const LOCATION_POSITIONER = {
  side: "top",
  align: "start",
  sideOffset: 6,
  collisionAvoidance: { side: "none", align: "shift", fallbackAxisSide: "none" },
  className: "z-50 w-[min(21rem,calc(100vw-1.5rem))] outline-none",
} as const;

export const LOCATION_LIST_CLASS =
  "max-h-[min(16rem,calc(var(--available-height,100dvh)-6rem))] overflow-y-auto overscroll-contain";

export const LOCATION_POPUP_CLASS =
  "absolute inset-x-0 bottom-0 origin-bottom-left rounded-card bg-menu p-1 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

export type Loadable<T> =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly value: T }
  | { readonly kind: "error"; readonly message: string };

export const attachableWorktrees = (
  worktrees: ReadonlyArray<WorktreeInfo>,
  currentPath: string | null,
): ReadonlyArray<WorktreeInfo> =>
  worktrees.filter((entry) => !entry.isMain && !entry.isBare && entry.path !== currentPath);

type Removability =
  | { readonly kind: "removable" }
  | { readonly kind: "needs-force"; readonly reason: string; readonly detail: string }
  | { readonly kind: "blocked"; readonly reason: string; readonly detail: string };

export const worktreeRemovability = (
  entry: WorktreeInfo,
  currentPath: string | null,
): Removability => {
  if (entry.isMain) {
    return {
      kind: "blocked",
      reason: "Main checkout",
      detail: "The project's main checkout can't be removed.",
    };
  }
  const users = entry.usedBy ?? [];
  if (entry.path === currentPath || users.length > 0) {
    return {
      kind: "blocked",
      reason: "In use",
      detail:
        users.length > 0
          ? `Used by ${users.map((title) => `"${title}"`).join(", ")}. Delete those threads or move them to local first.`
          : "This thread is using this worktree. Switch to local checkout first.",
    };
  }
  if (entry.isDirty === true) {
    return {
      kind: "needs-force",
      reason: "Uncommitted",
      detail: "Has uncommitted changes. Removing it discards them.",
    };
  }
  return { kind: "removable" };
};

const worktreeRef = (entry: WorktreeInfo) => entry.branch ?? entry.head?.slice(0, 8) ?? "detached";

function GuardBadge({ state }: { readonly state: Exclude<Removability, { kind: "removable" }> }) {
  return (
    <span
      data-worktree-guard
      title={state.detail}
      className={
        state.kind === "needs-force"
          ? "shrink-0 rounded-chip bg-warning/12 px-1.5 py-0.5 text-[0.6875rem] font-medium text-warning"
          : "shrink-0 text-meta text-fg-faint"
      }
    >
      {state.reason}
      <span className="sr-only">: {state.detail}</span>
    </span>
  );
}

export function SubViewHeader({
  title,
  onBack,
}: {
  readonly title: string;
  readonly onBack: () => void;
}) {
  return (
    <div className="flex items-center gap-1 px-1 pt-0.5 pb-1">
      <button
        type="button"
        tabIndex={0}
        aria-label="Back"
        onClick={onBack}
        data-roving-item
        className="flex size-6 cursor-pointer items-center justify-center rounded-chip text-fg-muted outline-none hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
      >
        <Icon icon={ChevronLeftIcon} className="size-3.5" />
      </button>
      <span className="text-label font-medium text-fg">{title}</span>
    </div>
  );
}

function ListState({ state }: { readonly state: Loadable<unknown> }) {
  if (state.kind === "error") {
    return <p className="px-2 py-2 text-label text-danger">{state.message}</p>;
  }
  return (
    <div className="flex items-center gap-2 px-2 py-2 text-label text-fg-muted">
      <DotSpinner variant="working" label="Loading worktrees" className="size-3" />
      Loading worktrees…
    </div>
  );
}

function WorktreeIdentity({ entry }: { readonly entry: WorktreeInfo }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate font-mono text-label text-fg">{worktreeRef(entry)}</span>
      <span title={entry.path} className="block truncate text-[0.6875rem] text-fg-faint">
        {worktreeLabel(entry.path)}
      </span>
    </span>
  );
}

export function NewWorktreeView({
  busy,
  defaultStartFromOrigin,
  onBack,
  onSubmit,
}: {
  readonly busy: boolean;
  readonly defaultStartFromOrigin: boolean;
  readonly onBack: () => void;
  readonly onSubmit: (input: MoveToWorktreeInput) => void;
}) {
  const [branch, setBranch] = useState("");
  const [startFromOrigin, setStartFromOrigin] = useState(defaultStartFromOrigin);
  const trimmed = branch.trim();
  return (
    <form
      className="flex flex-col gap-2 px-1 pb-1"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(trimmed.length > 0 ? { branch: trimmed, startFromOrigin } : { startFromOrigin });
      }}
    >
      <SubViewHeader title="Move to new worktree" onBack={onBack} />
      <label className="flex flex-col gap-1 px-1">
        <span className="text-meta text-fg-muted">Branch</span>
        <GitInput
          value={branch}
          onChange={(event) => setBranch(event.target.value)}
          placeholder="Generated from the thread title"
          className="font-mono"
          autoFocus
        />
      </label>
      <div className="flex items-center justify-between gap-3 px-1">
        <span className="text-label text-fg-secondary">Start from origin</span>
        <Switch
          checked={startFromOrigin}
          onCheckedChange={setStartFromOrigin}
          aria-label="Start from origin"
        />
      </div>
      <p className="px-1 text-meta text-fg-faint">
        Carries your branch and uncommitted changes. Ignored files and running processes stay
        behind.
      </p>
      <Button
        type="submit"
        tabIndex={0}
        variant="primary"
        size="md"
        disabled={busy}
        className="mx-1"
      >
        {busy && <DotSpinner variant="working" label="Moving" className="size-3" />}
        Create and move
      </Button>
    </form>
  );
}

export function AttachWorktreeView({
  worktrees,
  currentPath,
  busy,
  onBack,
  onAttach,
}: {
  readonly worktrees: Loadable<ReadonlyArray<WorktreeInfo>>;
  readonly currentPath: string | null;
  readonly busy: boolean;
  readonly onBack: () => void;
  readonly onAttach: (entry: WorktreeInfo) => void;
}) {
  const entries =
    worktrees.kind === "ready" ? attachableWorktrees(worktrees.value, currentPath) : null;
  return (
    <div className="flex flex-col">
      <SubViewHeader title="Attach existing worktree" onBack={onBack} />
      {entries === null ? (
        <ListState state={worktrees} />
      ) : entries.length === 0 ? (
        <p className="px-2 py-2 text-label text-fg-muted">No other worktrees for this project.</p>
      ) : (
        <div className={LOCATION_LIST_CLASS}>
          {entries.map((entry) => (
            <button
              key={entry.path}
              type="button"
              tabIndex={0}
              disabled={busy}
              onClick={() => onAttach(entry)}
              data-roving-item
              className={`${ACTION_CLASS} h-auto py-1.5`}
            >
              <Icon icon={GitBranchIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
              <WorktreeIdentity entry={entry} />
              {entry.isDirty === true && (
                <span className="size-1.5 shrink-0 rounded-full bg-warning" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ManageWorktreesView({
  projectId,
  worktrees,
  currentPath,
  onBack,
  onRemoved,
}: {
  readonly projectId: string;
  readonly worktrees: Loadable<ReadonlyArray<WorktreeInfo>>;
  readonly currentPath: string | null;
  readonly onBack: () => void;
  readonly onRemoved: () => void;
}) {
  const [removing, setRemoving] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [discard, setDiscard] = useState<{
    readonly entry: WorktreeInfo;
    readonly open: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const viewRef = useRef<HTMLDivElement | null>(null);

  // A removed row takes focus with it; without a new target the popover's arrow keys stop working.
  useLayoutEffect(() => {
    if (document.activeElement !== document.body) return;
    viewRef.current?.querySelector<HTMLElement>("[data-roving-item]:not(:disabled)")?.focus();
  }, [worktrees]);

  const remove = (path: string) => {
    if (confirming !== path) {
      setConfirming(path);
      return;
    }
    setRemoving(path);
    setError(null);
    void getPlatformApi()
      .then((api) => api.removeProjectWorktree(projectId, { path }))
      .then(onRemoved, (cause: unknown) =>
        setError(describeApiError(cause, "Could not remove worktree.")),
      )
      .finally(() => {
        setRemoving(null);
        setConfirming(null);
      });
  };

  const discardAndRemove = async (path: string) => {
    setError(null);
    try {
      const api = await getPlatformApi();
      await api.removeProjectWorktree(projectId, { path, force: true });
      onRemoved();
    } catch (cause) {
      setError(describeApiError(cause, "Could not remove worktree."));
    }
  };

  const entries = worktrees.kind === "ready" ? worktrees.value.filter((e) => !e.isBare) : null;
  const discardRef = discard === null ? "" : worktreeRef(discard.entry);
  return (
    <div ref={viewRef} className="flex flex-col">
      <SubViewHeader title="Manage worktrees" onBack={onBack} />
      {error !== null && <p className="px-2 pb-1 text-label text-danger">{error}</p>}
      {entries === null ? (
        <ListState state={worktrees} />
      ) : (
        <div className={LOCATION_LIST_CLASS}>
          {entries.map((entry) => {
            const state = worktreeRemovability(entry, currentPath);
            const label = worktreeLabel(entry.path);
            return (
              <div
                key={entry.path}
                data-worktree-row
                className="flex items-center gap-2 rounded-row px-2 py-1.5"
              >
                <Icon icon={GitBranchIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
                <WorktreeIdentity entry={entry} />
                {state.kind !== "removable" && <GuardBadge state={state} />}
                {state.kind === "needs-force" && (
                  <Button
                    type="button"
                    tabIndex={0}
                    variant="ghost"
                    size="sm"
                    disabled={removing !== null}
                    data-roving-item
                    aria-label={`Discard changes and remove worktree ${label}`}
                    onClick={() => {
                      setConfirming(null);
                      setDiscard({ entry, open: true });
                    }}
                  >
                    <Icon icon={TrashIcon} />
                  </Button>
                )}
                {state.kind === "removable" && (
                  <Button
                    type="button"
                    tabIndex={0}
                    variant={confirming === entry.path ? "destructive" : "ghost"}
                    size="sm"
                    disabled={removing !== null}
                    data-roving-item
                    aria-label={`Remove worktree ${label}`}
                    onClick={() => remove(entry.path)}
                  >
                    {removing === entry.path ? (
                      <DotSpinner variant="working" label="Removing" className="size-3" />
                    ) : (
                      <Icon icon={TrashIcon} />
                    )}
                    {confirming === entry.path && "Remove"}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
      <ConfirmDialog
        open={discard?.open === true}
        onOpenChange={(open) => setDiscard((prev) => (prev === null ? null : { ...prev, open }))}
        title="Discard changes and remove worktree?"
        description={
          <>
            <span className="font-mono text-fg">{discardRef}</span> has uncommitted changes.
            Removing the worktree deletes them permanently.
          </>
        }
        confirmLabel="Discard & remove"
        onConfirm={() => (discard === null ? undefined : discardAndRemove(discard.entry.path))}
      >
        <p className="break-all font-mono text-meta text-fg-faint">{discard?.entry.path}</p>
      </ConfirmDialog>
    </div>
  );
}
