import { THREAD_TITLE_MAX_LENGTH, type Thread } from "@scuttle/contracts";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert, DialogShell, DialogTitle } from "@/components/ui/DialogShell.tsx";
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

interface FailedRename {
  readonly target: RenameThreadTarget;
  readonly draft: string;
}

function RenameThreadForm({
  thread,
  initialDraft,
  failed,
  onClose,
  onSave,
}: {
  readonly thread: RenameThreadTarget;
  readonly initialDraft: string;
  readonly failed: boolean;
  readonly onClose: () => void;
  readonly onSave: (title: string) => void;
}) {
  const [draft, setDraft] = useState(initialDraft);

  const nextTitle = nextThreadTitle(thread.title, draft);
  const canSave = draft.trim().length > 0;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave) return;
    if (nextTitle === null) onClose();
    else onSave(nextTitle);
  };

  return (
    <form onSubmit={submit}>
      <div className="flex flex-col gap-3 px-5 pt-5 pb-1">
        <DialogTitle>Rename thread</DialogTitle>
        <input
          type="text"
          aria-label="Thread title"
          maxLength={THREAD_TITLE_MAX_LENGTH}
          value={draft}
          autoFocus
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
        <Button type="button" variant="ghost" size="dialog" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="dialog" disabled={!canSave}>
          Save
        </Button>
      </div>
    </form>
  );
}

/**
 * Saving closes the dialog at once and the new title shows optimistically. If the save fails, the
 * title rolls back and the dialog reopens with the typed title and the error.
 */
export function RenameThreadDialog({
  thread,
  onOpenChange,
  onRename,
  returnFocus,
}: RenameThreadDialogProps) {
  const [failure, setFailure] = useState<FailedRename | null>(null);
  const target = thread ?? failure?.target ?? null;
  const retrying = failure !== null && failure.target.id === target?.id;

  const close = () => {
    setFailure(null);
    onOpenChange(false);
  };

  const save = (renamed: RenameThreadTarget, title: string) => {
    close();
    void Promise.resolve(onRename(renamed.id, title)).catch(() =>
      setFailure({ target: renamed, draft: title }),
    );
  };

  return (
    <DialogShell
      open={target !== null}
      onOpenChange={(open) => (open ? onOpenChange(true) : close())}
      className="top-[22vh] w-[min(25.625rem,calc(100vw-2rem))]"
      {...(returnFocus
        ? { popupRef: returnFocus.popupRef, finalFocus: returnFocus.finalFocus }
        : {})}
    >
      {target !== null && (
        <RenameThreadForm
          key={`${target.id}:${retrying}`}
          thread={target}
          initialDraft={retrying ? failure.draft : target.title}
          failed={retrying}
          onClose={close}
          onSave={(title) => save(target, title)}
        />
      )}
    </DialogShell>
  );
}
