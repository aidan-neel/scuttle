import { Check as CheckIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { charsToTokens } from "@scuttle/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { editedDraft, type InstructionDraft } from "./documents.ts";

const SAVED_CONFIRM_MS = 1800;

const MODES = [
  { value: "edit", label: "Edit" },
  { value: "preview", label: "Preview" },
] as const;

type Mode = (typeof MODES)[number]["value"];
type SavePhase = "idle" | "saving" | "saved";

const sizeLabel = (text: string): string => {
  const characters = text.length.toLocaleString("en-US");
  const tokens = charsToTokens(text.length).toLocaleString("en-US");
  return `${characters} characters, about ${tokens} tokens`;
};

const draftLabel = (draft: InstructionDraft, content: string): string =>
  draft.source === content ? "Unsaved changes" : "Saved text changed since you started editing";

interface InstructionsEditorProps {
  readonly title: string;
  readonly mark: ReactNode;
  readonly placeholder: string;
  readonly maxLength: number;
  readonly content: string;
  /** Where the saved text came from, shown while there is nothing to save. */
  readonly savedLabel: string;
  readonly draft: InstructionDraft | null;
  readonly onDraftChange: (draft: InstructionDraft | null) => void;
  readonly onSave: (content: string) => Promise<unknown>;
  /** Sits at the end of the header: what decides who gets these instructions. */
  readonly control: ReactNode;
  /** Sits beside the size, for example to load or restore the starter. */
  readonly action?: ReactNode;
}

export function InstructionsEditor({
  title,
  mark,
  placeholder,
  maxLength,
  content,
  savedLabel,
  draft,
  onDraftChange,
  onSave,
  control,
  action,
}: InstructionsEditorProps) {
  const [mode, setMode] = useState<Mode>("edit");
  const [phase, setPhase] = useState<SavePhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const value = draft?.value ?? content;
  const dirty = value !== content;

  useEffect(() => {
    if (phase !== "saved") return;
    const timer = window.setTimeout(() => setPhase("idle"), SAVED_CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const edit = (next: string) => {
    onDraftChange(editedDraft(draft, content, next));
    setPhase("idle");
  };

  const save = async () => {
    if (!dirty || phase === "saving") return;
    setPhase("saving");
    setError(null);
    try {
      await onSave(value);
      onDraftChange(null);
      setPhase("saved");
    } catch (cause: unknown) {
      setError(describeApiError(cause, "Could not save the instructions."));
      setPhase("idle");
    }
  };

  return (
    <section
      aria-label={`${title} instructions`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-canvas bg-panel shadow-raised"
    >
      <header className="flex h-14 shrink-0 items-center gap-2.5 pr-4 pl-5">
        {mark}
        <h2 className="truncate text-title font-medium text-fg">{title}</h2>
        <div className="ml-auto flex shrink-0 items-center gap-4">
          <SegmentedControl
            label="Editor view"
            value={mode}
            options={MODES}
            onValueChange={setMode}
          />
          {control}
        </div>
      </header>

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        <div className="flex min-h-full max-w-[50rem] flex-col px-5 pt-2 pb-8">
          {mode === "edit" ? (
            <textarea
              aria-label={title}
              value={value}
              maxLength={maxLength}
              spellCheck={false}
              readOnly={phase === "saving"}
              placeholder={placeholder}
              onChange={(event) => edit(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "s" || !(event.ctrlKey || event.metaKey)) return;
                event.preventDefault();
                void save();
              }}
              className="block field-sizing-content min-h-60 w-full flex-1 resize-none bg-transparent text-body leading-6 text-fg outline-none placeholder:text-fg-faint"
            />
          ) : (
            <div className="response-prose text-body text-fg-secondary">
              {value.trim().length === 0 ? (
                <p className="text-fg-muted">Nothing to preview.</p>
              ) : (
                <MarkdownView content={value} />
              )}
            </div>
          )}
        </div>
      </div>

      {error !== null && (
        <p role="alert" className="shrink-0 px-5 pb-1 text-label text-pretty text-danger">
          {error}
        </p>
      )}

      <footer className="flex min-h-13 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 py-2 pr-4 pl-5 text-label text-fg-muted">
        <span>{draft !== null && dirty ? draftLabel(draft, content) : savedLabel}</span>
        {value.length > 0 && <span className="tabular-nums">{sizeLabel(value)}</span>}
        <div className="ml-auto flex items-center gap-2">
          {action}
          {dirty && phase !== "saving" && (
            <Button variant="ghost" onClick={() => onDraftChange(null)}>
              Discard
            </Button>
          )}
          <SaveButton phase={phase} dirty={dirty} onSave={() => void save()} />
        </div>
      </footer>
    </section>
  );
}

function SaveButton({
  phase,
  dirty,
  onSave,
}: {
  readonly phase: SavePhase;
  readonly dirty: boolean;
  readonly onSave: () => void;
}) {
  if (phase === "saved" && !dirty) {
    return (
      <span
        role="status"
        className="inline-flex h-7 items-center gap-1.5 px-[0.5625rem] text-button font-medium text-success"
      >
        <Icon icon={CheckIcon} className="size-[0.9375rem] motion-safe:animate-check-pop" />
        Saved
      </span>
    );
  }

  return (
    <Button
      variant={dirty ? "keycap" : "quiet"}
      disabled={!dirty || phase === "saving"}
      onClick={onSave}
    >
      {phase === "saving" && <DotSpinner variant="working" label="Saving" />}
      {phase === "saving" ? "Saving…" : "Save"}
    </Button>
  );
}
