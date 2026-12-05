import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { decideTitleCommit } from "./issueDrafts.ts";

const TITLE_TEXT = "text-[1.3125rem] leading-[1.3] font-semibold tracking-tight text-fg";

interface IssueSheetTitleProps {
  readonly id: string;
  readonly issueId: string;
  readonly title: string;
  readonly onRename: (title: string) => void;
}

export function IssueSheetTitle({ id, issueId, title, onRename }: IssueSheetTitleProps) {
  const [editing, setEditing] = useState<{
    readonly issueId: string;
    readonly base: string;
    readonly draft: string;
  } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const active = editing?.issueId === issueId ? editing : null;

  const commit = () => {
    if (active === null) return;
    setEditing(null);
    const next = decideTitleCommit(active.draft, active.base, title);
    if (next !== null) onRename(next);
  };

  const leave = (save: boolean) => {
    flushSync(save ? commit : () => setEditing(null));
    buttonRef.current?.focus();
  };

  if (active === null) {
    return (
      <h2 className="min-w-0">
        <button
          ref={buttonRef}
          type="button"
          tabIndex={0}
          aria-label={`Title: ${title}. Edit title`}
          onClick={() => setEditing({ issueId, base: title, draft: title })}
          className={`-mx-1.5 block w-[calc(100%+0.75rem)] cursor-text rounded-control px-1.5 py-0.5 text-left break-words outline-none transition-colors hover:bg-fg/[0.03] focus-visible:shadow-focus ${TITLE_TEXT}`}
        >
          <span id={id}>{title}</span>
        </button>
      </h2>
    );
  }

  return (
    <div className="space-y-1">
      <textarea
        id={id}
        autoFocus
        rows={2}
        aria-label="Title"
        value={active.draft}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setEditing({ ...active, draft: e.target.value.replace(/\n/g, " ") })}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            leave(true);
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            leave(false);
          }
        }}
        className={`-mx-1.5 block w-[calc(100%+0.75rem)] resize-none rounded-control bg-panel px-1.5 py-0.5 shadow-raised outline-none [field-sizing:content] focus-visible:shadow-focus ${TITLE_TEXT}`}
      />
      <p className="text-meta text-fg-muted">Enter saves, Escape cancels.</p>
    </div>
  );
}
