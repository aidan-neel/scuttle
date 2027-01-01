import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import type { SidebarActions, SidebarConfirm } from "./sidebarContext.ts";

const copyFor = (confirm: SidebarConfirm) => {
  switch (confirm.kind) {
    case "delete-threads": {
      const count = confirm.threadIds.length;
      return {
        title: count === 1 ? "Delete thread?" : `Delete ${count} threads?`,
        description: "This can't be undone.",
        confirmLabel: "Delete",
      };
    }
    case "delete-folder":
      return {
        title: `Delete ${confirm.folder.name}?`,
        description:
          confirm.count === 1
            ? "Its thread moves back to Threads."
            : `Its ${confirm.count} threads move back to Threads.`,
        confirmLabel: "Delete",
      };
    case "demote":
      return {
        title: `Make ${confirm.captain.name} a regular thread?`,
        description: "Its Captain settings are deleted and its Crew go back to Threads.",
        confirmLabel: "Make regular thread",
      };
  }
};

const run = (confirm: SidebarConfirm, actions: SidebarActions): Promise<boolean> => {
  switch (confirm.kind) {
    case "delete-threads":
      return actions.deleteThreads(confirm.threadIds);
    case "delete-folder":
      return actions.deleteFolder(confirm.folder.id);
    case "demote":
      return actions.demote(confirm.captain.threadId);
  }
};

export function SidebarConfirmDialog({
  confirm,
  actions,
  onClose,
}: {
  readonly confirm: SidebarConfirm | null;
  readonly actions: SidebarActions;
  readonly onClose: () => void;
}) {
  // Keeps the copy on screen while the dialog fades out.
  const [last, setLast] = useState(confirm);
  if (confirm !== null && confirm !== last) setLast(confirm);
  const shown = confirm ?? last;
  if (shown === null) return null;

  return (
    <ConfirmDialog
      {...copyFor(shown)}
      open={confirm !== null}
      onOpenChange={(open) => !open && onClose()}
      onConfirm={async () => {
        if (!(await run(shown, actions))) throw new Error("Sidebar action failed.");
      }}
    />
  );
}
