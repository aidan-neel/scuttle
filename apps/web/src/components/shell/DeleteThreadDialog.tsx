import type { Thread, ThreadWorktreeStatus } from "@scuttle/contracts";
import { Fragment, useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";

export interface DeleteThreadOptions {
  readonly discardWorktreeChanges: boolean;
}

type WorktreeCheck =
  | { readonly kind: "checking" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly status: ThreadWorktreeStatus };

const changeCount = (count: number) =>
  count === 1 ? "1 uncommitted change" : `${count} uncommitted changes`;

function WorktreePath({ path }: { readonly path: string }) {
  return (
    <span className="font-mono break-words">
      {path.split(/([/\\])/).map((part, index) => (
        <Fragment key={index}>
          {part}
          {index % 2 === 1 && <wbr />}
        </Fragment>
      ))}
    </span>
  );
}

function DirtyWorktreeNotice({
  status,
  path,
  discard,
  onDiscardChange,
}: {
  readonly status: ThreadWorktreeStatus;
  readonly path: string;
  readonly discard: boolean;
  readonly onDiscardChange: (discard: boolean) => void;
}) {
  const outcome = discard
    ? "Deleting the thread permanently discards these changes and removes the worktree at"
    : "Deleting the thread keeps the worktree and its files at";

  return (
    <div className="flex flex-col gap-2.5 rounded-control border border-warning/30 bg-warning/10 px-3 py-2.5 text-label text-fg">
      <p role="alert">
        Worktree <span className="font-mono">{status.branch}</span> has{" "}
        {changeCount(status.changedFileCount)}. {outcome} <WorktreePath path={path} />.
      </p>
      <div className="flex items-center justify-between gap-3 text-fg-secondary">
        <span>Also discard uncommitted changes and remove worktree</span>
        <Switch
          checked={discard}
          onCheckedChange={onDiscardChange}
          aria-label="Also discard uncommitted changes and remove worktree"
        />
      </div>
    </div>
  );
}

function worktreeNote(check: WorktreeCheck) {
  if (check.kind === "checking") return "Checking its worktree for uncommitted changes…";
  if (check.kind === "unavailable") {
    return "Couldn't check its worktree. A worktree with uncommitted changes stays on disk.";
  }
  const { status } = check;
  if (!status.exists || status.path === null) return null;
  if (!status.ownedByThread) return `Its worktree at ${status.path} stays on disk.`;
  return `Its worktree on ${status.branch} has no uncommitted changes and will be removed.`;
}

export function DeleteThreadDialog({
  thread,
  open,
  onOpenChange,
  onDelete,
  returnFocus,
}: {
  readonly thread: Thread | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDelete: (thread: Thread, options: DeleteThreadOptions) => Promise<void>;
  readonly returnFocus?: OpenerReturnFocus;
}) {
  const [loaded, setLoaded] = useState<{
    readonly threadId: string;
    readonly check: WorktreeCheck;
  } | null>(null);
  const [discard, setDiscard] = useState(false);
  const checkedThreadId = open && thread?.runtime === "worktree" ? thread.id : null;
  const check: WorktreeCheck | null =
    checkedThreadId === null
      ? null
      : loaded?.threadId === checkedThreadId
        ? loaded.check
        : { kind: "checking" };

  useEffect(() => {
    if (checkedThreadId === null) return;
    let live = true;
    void getPlatformApi()
      .then((api) => api.getThreadWorktreeStatus(checkedThreadId))
      .then(
        (status): WorktreeCheck => ({ kind: "ready", status }),
        (): WorktreeCheck => ({ kind: "unavailable" }),
      )
      .then((next) => {
        if (live) setLoaded({ threadId: checkedThreadId, check: next });
      });
    return () => {
      live = false;
    };
  }, [checkedThreadId]);

  const changeOpen = (next: boolean) => {
    if (!next) {
      setLoaded(null);
      setDiscard(false);
    }
    onOpenChange(next);
  };

  const dirty =
    check?.kind === "ready" &&
    check.status.exists &&
    check.status.ownedByThread &&
    check.status.dirty &&
    check.status.path !== null;
  const note = check === null || dirty ? null : worktreeNote(check);
  const title = thread?.title ?? "This thread";

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={changeOpen}
      title="Delete thread?"
      description={
        <>
          “{title}” and its conversation history will be permanently deleted.
          {note !== null && ` ${note}`}
        </>
      }
      confirmLabel={dirty && discard ? "Delete and discard" : "Delete thread"}
      {...(returnFocus ? { returnFocus } : {})}
      onConfirm={async () => {
        if (thread === null) return;
        await onDelete(thread, { discardWorktreeChanges: dirty && discard });
      }}
    >
      {dirty && (
        <DirtyWorktreeNotice
          status={check.status}
          path={check.status.path}
          discard={discard}
          onDiscardChange={setDiscard}
        />
      )}
    </ConfirmDialog>
  );
}
