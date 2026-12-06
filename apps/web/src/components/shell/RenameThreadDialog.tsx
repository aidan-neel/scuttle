import { THREAD_TITLE_MAX_LENGTH, type Thread } from "@scuttle/contracts";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert, DialogShell, DialogTitle } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { nextThreadTitle } from "./ThreadTitleInput.tsx";

export interface RenameThreadTarget {
  readonly id: Thread["id"];
  readonly title: string;
}

interface RenameThreadDialogProps {
  readonly thread: RenameThreadTarget | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRename: (threadId: Thread["id"], title: string) => Promise<unknown> | void;
  readonly returnFocus?: OpenerReturnFocus;
}

function RenameThreadForm({
  thread,
  onClose,
  onRename,
}: {
  readonly thread: RenameThreadTarget;
  readonly onClose: () => void;
  readonly onRename: (threadId: Thread["id"], title: string) => Promise<unknown> | void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(thread.title);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  const nextTitle = nextThreadTitle(thread.title, draft);
  const trimmed = draft.trim();
  const canSave = trimmed.length > 0;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || !canSave) return;
    if (nextTitle === null) {
      onClose();
      return;
    }
    setPending(true);
    setFailed(false);
    try {
      await onRename(thread.id, nextTitle);
      onClose();
    } catch {
      setFailed(true);
    }
    setPending(false);
  };

  return (
    <form onSubmit={(event) => void submit(event)}>
      <div className="flex flex-col gap-3 px-5 pt-5 pb-1">
        <DialogTitle>Rename thread</DialogTitle>
        <input
          ref={inputRef}
          type="text"
          aria-label="Thread title"
          maxLength={THREAD_TITLE_MAX_LENGTH}
          value={draft}
          autoFocus
          disabled={pending}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          placeholder="Thread title"
          className="h-9 w-full rounded-control bg-chrome px-3 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus disabled:opacity-50"
        />
      </div>
      <div className="flex items-center gap-2 py-4 pr-4 pl-5">
        <div className="min-w-0 flex-1">
          {failed && <DialogAlert message="Could not rename thread." />}
        </div>
        <Button type="button" variant="ghost" size="dialog" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="dialog" disabled={!canSave || pending}>
          {pending && <DotSpinner variant="working" label="Saving" />}
          Save
        </Button>
      </div>
    </form>
  );
}

// The element focus should return to once the dialog closes, or null when it is not a control.
export const currentOpener = (): HTMLElement | null => {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
};

export function RenameThreadDialog({
  thread,
  onOpenChange,
  onRename,
  returnFocus,
}: RenameThreadDialogProps) {
  return (
    <DialogShell
      open={thread !== null}
      onOpenChange={onOpenChange}
      className="top-[22vh] w-[min(25.625rem,calc(100vw-2rem))]"
      {...(returnFocus
        ? { popupRef: returnFocus.popupRef, finalFocus: returnFocus.finalFocus }
        : {})}
    >
      {thread !== null && (
        <RenameThreadForm
          key={thread.id}
          thread={thread}
          onClose={() => onOpenChange(false)}
          onRename={onRename}
        />
      )}
    </DialogShell>
  );
}
