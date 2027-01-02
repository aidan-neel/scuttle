import type { ProviderKind } from "@scuttle/contracts";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { PaneFailed } from "../workspace/PaneNotice.tsx";
import { DriveMarkdown } from "./DriveMarkdown.tsx";

const MARKDOWN = /\.(?:md|markdown)$/i;
const BODY = "min-h-0 flex-1 overflow-y-auto overscroll-contain px-6.5 pt-2.5 pb-6";

export type DriveEditorView =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly onRetry: () => void }
  | { readonly kind: "read"; readonly text: string }
  | { readonly kind: "edit"; readonly draft: string; readonly canSave: boolean };

interface DriveEditorProps {
  readonly path: string;
  readonly view: DriveEditorView;
  readonly readers: ReadonlyArray<ProviderKind>;
  readonly saving: boolean;
  readonly error: string | null;
  readonly onEdit: () => void;
  readonly onDraft: (text: string) => void;
  readonly onCancel: () => void;
  readonly onEscape: () => void;
  readonly onSave: () => void;
}

export function DriveEditor({
  path,
  view,
  readers,
  saving,
  error,
  onEdit,
  onDraft,
  onCancel,
  onEscape,
  onSave,
}: DriveEditorProps) {
  const editRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const editing = view.kind === "edit";

  useEffect(() => {
    if (wasEditing.current && !editing) editRef.current?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    }
    if (event.key === "s" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (view.kind === "edit" && view.canSave && !saving) onSave();
    }
  };

  return (
    <section
      aria-label={path}
      className="mr-2 mb-3 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-card bg-panel shadow-raised @max-[37rem]/pane:ml-2"
    >
      <div className="flex h-10.5 shrink-0 items-center gap-2 pr-2 pl-4.5">
        <span className="type-mono-label min-w-0 truncate font-semibold text-fg">{path}</span>
        <div className="flex min-w-0 flex-1 items-center justify-end">
          {error !== null && <DialogAlert message={error} />}
          {error === null && !editing && readers.length > 0 && (
            <div className="flex shrink-0 items-center gap-1.5 pr-1.5 text-meta text-fg-faint @max-[28rem]/pane:hidden">
              Read by
              {readers.map((reader) => (
                <BrandLogo key={reader} brand={reader} className="size-3.5" />
              ))}
            </div>
          )}
        </div>
        {editing ? (
          <>
            <Button
              variant="ghost"
              disabled={saving}
              onClick={onCancel}
              className="h-6.5 px-2.5 font-medium"
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={saving || !view.canSave}
              onClick={onSave}
              className="h-6.5 px-2.5"
            >
              {saving && <DotSpinner variant="working" label="Saving" />}
              Save
            </Button>
          </>
        ) : (
          <Button
            ref={editRef}
            disabled={view.kind !== "read"}
            onClick={onEdit}
            className="h-6.5 px-2.5 font-medium"
          >
            Edit
          </Button>
        )}
      </div>
      {view.kind === "loading" && (
        <div className="grid flex-1 place-items-center">
          <DotSpinner variant="loading" label="Loading" />
        </div>
      )}
      {view.kind === "failed" && <PaneFailed onRetry={view.onRetry} className="flex-1" />}
      {view.kind === "read" && (
        <div tabIndex={0} className={`${BODY} outline-none`}>
          {MARKDOWN.test(path) ? (
            <DriveMarkdown text={view.text} />
          ) : (
            <pre className="type-mono-code whitespace-pre-wrap text-fg-secondary">{view.text}</pre>
          )}
        </div>
      )}
      {view.kind === "edit" && (
        <textarea
          autoFocus
          aria-label={`Edit ${path}`}
          value={view.draft}
          readOnly={saving}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={onKeyDown}
          className={`${BODY} type-mono-inline resize-none bg-transparent leading-5.5 text-fg caret-fg outline-none`}
        />
      )}
    </section>
  );
}
