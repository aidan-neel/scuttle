import type { Thread } from "@scuttle/contracts";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import type { UnifiedThreadRow } from "@/lib/useFleetThreads.ts";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import type { DeleteThreadOptions } from "./DeleteThreadDialog.tsx";
import type { RenameThreadTarget } from "./RenameThreadDialog.tsx";
import type { SnoozeTarget } from "./SnoozeDialog.tsx";
import {
  LazyConfirmDialog,
  LazyDeleteThreadDialog,
  LazyMoveEnvironmentDialog,
  LazyPromoteThreadDialog,
  LazyRenameThreadDialog,
  LazySnoozeDialog,
  LazyThreadWorkersModal,
} from "./lazyDialogs.ts";

type LiveRow = Extract<UnifiedThreadRow, { readonly kind: "live" }>;
type CloudRow = Extract<UnifiedThreadRow, { readonly kind: "cloud" }>;

export function ThreadListDialogs({
  workersRow,
  workersOpen,
  onWorkersOpenChange,
  movingRow,
  moveOpen,
  onMoveOpenChange,
  promotingThread,
  promoteOpen,
  onPromoteOpenChange,
  deleting,
  onDeletingChange,
  onConfirmDelete,
  onConfirmCloudDelete,
  deleteReturnFocus,
  snoozing,
  onSnoozingChange,
  onSnooze,
  renaming,
  onRenamingChange,
  onRename,
  renameReturnFocus,
}: {
  readonly workersRow: LiveRow | null;
  readonly workersOpen: boolean;
  readonly onWorkersOpenChange: (open: boolean) => void;
  readonly movingRow: UnifiedThreadRow | null;
  readonly moveOpen: boolean;
  readonly onMoveOpenChange: (open: boolean) => void;
  readonly promotingThread: Thread | null;
  readonly promoteOpen: boolean;
  readonly onPromoteOpenChange: (open: boolean) => void;
  readonly deleting: UnifiedThreadRow | null;
  readonly onDeletingChange: (row: UnifiedThreadRow | null) => void;
  readonly onConfirmDelete: (row: LiveRow, options: DeleteThreadOptions) => Promise<void>;
  readonly onConfirmCloudDelete: (row: CloudRow) => Promise<void>;
  readonly deleteReturnFocus: OpenerReturnFocus;
  readonly snoozing: SnoozeTarget | null;
  readonly onSnoozingChange: (target: SnoozeTarget | null) => void;
  readonly onSnooze: (threadId: string, snoozedUntil: string) => Promise<void>;
  readonly renaming: { readonly row: UnifiedThreadRow; readonly target: RenameThreadTarget } | null;
  readonly onRenamingChange: () => void;
  readonly onRename: (row: UnifiedThreadRow, title: string) => Promise<unknown> | void;
  readonly renameReturnFocus: OpenerReturnFocus;
}) {
  return (
    <>
      {workersRow !== null && (
        <LazyMount when={workersOpen} onDismiss={() => onWorkersOpenChange(false)}>
          <LazyThreadWorkersModal
            thread={workersRow.thread}
            open={workersOpen}
            onOpenChange={onWorkersOpenChange}
          />
        </LazyMount>
      )}
      {movingRow !== null && (
        <LazyMount when={moveOpen} onDismiss={() => onMoveOpenChange(false)}>
          <LazyMoveEnvironmentDialog
            subject={
              movingRow.kind === "cloud"
                ? { kind: "cloud-thread", thread: movingRow.thread }
                : {
                    kind: "thread",
                    thread: movingRow.thread,
                    environmentId: movingRow.environment?.id ?? null,
                  }
            }
            open={moveOpen}
            onOpenChange={onMoveOpenChange}
          />
        </LazyMount>
      )}
      {promotingThread !== null && (
        <LazyMount when={promoteOpen} onDismiss={() => onPromoteOpenChange(false)}>
          <LazyPromoteThreadDialog
            thread={promotingThread}
            open={promoteOpen}
            onOpenChange={onPromoteOpenChange}
          />
        </LazyMount>
      )}
      <LazyMount
        when={deleting !== null && deleting.kind === "live"}
        onDismiss={() => onDeletingChange(null)}
      >
        {deleting !== null && deleting.kind === "live" && (
          <LazyDeleteThreadDialog
            thread={deleting.thread}
            open
            onOpenChange={(next) => !next && onDeletingChange(null)}
            onDelete={(_thread, options) => onConfirmDelete(deleting, options)}
            returnFocus={deleteReturnFocus}
          />
        )}
      </LazyMount>
      <LazyMount
        when={deleting !== null && deleting.kind === "cloud"}
        onDismiss={() => onDeletingChange(null)}
      >
        {deleting !== null && deleting.kind === "cloud" && (
          <LazyConfirmDialog
            open
            onOpenChange={(next) => !next && onDeletingChange(null)}
            title={`Delete ${deleting.thread.title}?`}
            description="This removes the synced thread from your account."
            confirmLabel="Delete thread"
            onConfirm={() => onConfirmCloudDelete(deleting)}
          />
        )}
      </LazyMount>
      <LazyMount when={snoozing !== null} onDismiss={() => onSnoozingChange(null)}>
        <LazySnoozeDialog
          thread={snoozing}
          onOpenChange={(next) => !next && onSnoozingChange(null)}
          onSnooze={onSnooze}
        />
      </LazyMount>
      <LazyMount when={renaming !== null} onDismiss={() => onRenamingChange()}>
        <LazyRenameThreadDialog
          thread={renaming?.target ?? null}
          onOpenChange={(next) => !next && onRenamingChange()}
          onRename={(_threadId, title) => {
            if (renaming !== null) return onRename(renaming.row, title);
          }}
          returnFocus={renameReturnFocus}
        />
      </LazyMount>
    </>
  );
}
