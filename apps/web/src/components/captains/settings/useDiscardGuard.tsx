import { type ReactNode, useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";

/** Runs an action that would drop an unsaved edit only after the person agrees to lose it. */
export const useDiscardGuard = (
  dirty: boolean,
): { readonly guard: (action: () => void) => void; readonly dialog: ReactNode } => {
  const [waiting, setWaiting] = useState<{ readonly run: () => void } | null>(null);

  return {
    guard: (action) => (dirty ? setWaiting({ run: action }) : action()),
    dialog: (
      <ConfirmDialog
        open={waiting !== null}
        onOpenChange={() => setWaiting(null)}
        title="Discard changes?"
        description="Your edits to this file aren't saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => waiting?.run()}
      />
    ),
  };
};
