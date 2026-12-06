import type { AgentIssue } from "@scuttle/contracts";
import { type SyntheticEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { classifyComposerPaste } from "@/components/home/ComposerLexicalPlugins.tsx";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  decideDraftSave,
  descriptionDrafts,
  hasConflict,
  rebaseDraft,
  startDraft,
  type TextDraft,
} from "./issueDrafts.ts";

// Hover cards are portaled, so their events bubble here without being DOM descendants.
const isFromLink = ({ target, currentTarget }: SyntheticEvent) =>
  !(target instanceof Element) ||
  !currentTarget.contains(target) ||
  target.closest("a, button") !== null;

interface IssueDescriptionProps {
  readonly issue: AgentIssue;
  readonly ownerName: string;
  readonly onSave: (description: string) => Promise<boolean>;
  readonly onPasteImages: (files: ReadonlyArray<File>) => void;
}

export function IssueDescription({
  issue,
  ownerName,
  onSave,
  onPasteImages,
}: IssueDescriptionProps) {
  const [draft, setDraftState] = useState<TextDraft | undefined>(() =>
    descriptionDrafts.get(issue.id),
  );
  const [draftIssueId, setDraftIssueId] = useState(issue.id);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const viewRef = useRef<HTMLElement | null>(null);

  if (draftIssueId !== issue.id) {
    setDraftIssueId(issue.id);
    setDraftState(descriptionDrafts.get(issue.id));
    setReviewing(false);
  }

  const setDraft = (next: TextDraft | undefined) => {
    setDraftState(next);
    if (next === undefined) descriptionDrafts.delete(issue.id);
    else descriptionDrafts.set(issue.id, next);
  };

  const cancel = () => {
    flushSync(() => setDraft(undefined));
    viewRef.current?.focus();
  };

  const save = async (next: TextDraft) => {
    const decision = decideDraftSave(next, issue.description);
    if (decision.kind === "unchanged") return setDraft(undefined);
    if (decision.kind === "conflict") return;
    setSaving(true);
    const saved = await onSave(decision.text);
    setSaving(false);
    if (saved) setDraft(undefined);
  };

  if (draft === undefined) {
    const empty = issue.description.trim().length === 0;
    return empty ? (
      <button
        ref={(node) => {
          viewRef.current = node;
        }}
        type="button"
        tabIndex={0}
        onClick={() => setDraft(startDraft(issue.description))}
        className="block w-full cursor-text rounded-control px-0 py-1 text-left text-body text-fg-muted outline-none transition-colors hover:text-fg-secondary focus-visible:shadow-focus"
      >
        Add a description…
      </button>
    ) : (
      <div
        ref={(node) => {
          viewRef.current = node;
        }}
        role="button"
        tabIndex={0}
        aria-label="Edit description"
        onClick={(e) => {
          if (!isFromLink(e)) setDraft(startDraft(issue.description));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !isFromLink(e)) setDraft(startDraft(issue.description));
        }}
        className="-mx-1.5 min-w-0 cursor-text rounded-control px-1.5 py-0.5 break-words outline-none transition-colors hover:bg-fg/[0.03] focus-visible:shadow-focus"
      >
        <MarkdownView content={issue.description} />
      </div>
    );
  }

  const conflict = hasConflict(draft, issue.description);

  return (
    <div className="space-y-2">
      {conflict && (
        <div
          role="alert"
          className="space-y-2 rounded-card border border-warning/40 bg-warning/10 px-3 py-2 text-label text-fg"
        >
          <p>{ownerName} changed the description while you were writing.</p>
          {reviewing && (
            <div className="max-h-48 overflow-y-auto rounded-control bg-canvas/60 px-2.5 py-1.5 text-fg-secondary">
              <MarkdownView content={issue.description || "_Empty description_"} />
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => setReviewing((open) => !open)}>
              {reviewing ? "Hide changes" : "Review changes"}
            </Button>
            {reviewing && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDraft(startDraft(issue.description));
                  setReviewing(false);
                }}
              >
                Use theirs
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const mine = rebaseDraft(draft, issue.description);
                setDraft(mine);
                setReviewing(false);
                void save(mine);
              }}
            >
              Save mine
            </Button>
          </div>
        </div>
      )}
      <textarea
        rows={6}
        autoFocus
        aria-label="Description"
        onFocus={(e) => {
          const end = e.currentTarget.value.length;
          e.currentTarget.setSelectionRange(end, end);
        }}
        value={draft.text}
        onChange={(e) => setDraft({ ...draft, text: e.target.value })}
        onPaste={(e) => {
          const paste = classifyComposerPaste(e.nativeEvent);
          if (paste?.kind !== "files") return;
          e.preventDefault();
          onPasteImages(paste.files);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancel();
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void save(draft);
          }
        }}
        placeholder="Write a description (Markdown supported)…"
        className="block w-full resize-y rounded-control bg-panel px-3 py-2 text-body leading-[1.55] text-fg shadow-raised outline-none placeholder:text-fg-muted focus-visible:shadow-focus"
      />
      <div className="flex items-center justify-end gap-1.5">
        <Button variant="ghost" size="md" onClick={cancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="md"
          disabled={saving || conflict}
          onClick={() => void save(draft)}
        >
          Save
        </Button>
      </div>
    </div>
  );
}
