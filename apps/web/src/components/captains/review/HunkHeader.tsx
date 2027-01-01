import { Check as CheckIcon } from "@mynaui/icons-react";
import type { HunkVerdict } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { InlineReply } from "@/components/inbox/InlineReply.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { ParsedHunk } from "./hunkHash.ts";
import type { HunkAction } from "./useHunkTasks.ts";

export type HunkState = "open" | "kept" | "rejected";

export const hunkState = (verdict: HunkVerdict | undefined): HunkState => {
  switch (verdict?.verdict) {
    case "keep":
    case "accept":
      return "kept";
    case "reject":
      return "rejected";
    case "comment":
    case undefined:
      return "open";
  }
};

const ACTION = "px-2 font-medium";

export function HunkHeader({
  hunk,
  verdict,
  disabled,
  busy,
  error,
  onAction,
}: {
  readonly hunk: ParsedHunk;
  readonly verdict: HunkVerdict | undefined;
  /** Verdicts are still loading or cannot be saved here. */
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  /** Resolves to whether it was saved. */
  readonly onAction: (action: HunkAction) => Promise<boolean>;
}) {
  const [writing, setWriting] = useState(false);
  const settleRef = useRef<HTMLButtonElement>(null);
  const state = hunkState(verdict);
  const open = state === "open";
  const comment = verdict?.comment ?? null;
  const locked = disabled || busy;

  const act = (action: HunkAction) => {
    setWriting(false);
    settleRef.current?.focus();
    void onAction(action);
  };

  return (
    <div
      role="group"
      aria-label={`${hunk.filePath} ${hunk.range}`}
      data-hunk-state={state}
      className="bg-(--wash)"
    >
      <div className="flex h-[2.125rem] items-center gap-2.5 pr-1.5 pl-3">
        <span className="flex min-w-0 flex-1 gap-2.5 type-mono-label">
          <span className="shrink-0 text-fg-muted">{hunk.range}</span>
          <span className="truncate text-fg-faint">{hunk.symbol}</span>
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {open ? (
            <>
              {comment === null && (
                <Button
                  variant="ghost"
                  size="sm"
                  className={ACTION}
                  aria-expanded={writing}
                  disabled={locked}
                  focusableWhenDisabled
                  onClick={() => setWriting(!writing)}
                >
                  Comment
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                className={ACTION}
                disabled={locked}
                focusableWhenDisabled
                onClick={() => act({ kind: "reject" })}
              >
                Reject
              </Button>
            </>
          ) : (
            <span
              role="status"
              className="mr-0.5 flex items-center gap-1 text-label text-fg-secondary"
            >
              {state === "kept" && (
                <Icon icon={CheckIcon} strokeWidth={2.2} className="size-3.5 text-success" />
              )}
              {state === "kept" ? "Kept" : "Rejected"}
            </span>
          )}
          <Button
            key="settle"
            ref={settleRef}
            variant={open ? "secondary" : "ghost"}
            size="sm"
            morphWidth={false}
            className={ACTION}
            disabled={locked}
            focusableWhenDisabled
            onClick={() => act({ kind: open ? "keep" : "undo" })}
          >
            {open ? "Keep" : "Undo"}
          </Button>
        </div>
      </div>
      {open && writing && comment === null ? (
        <div className="px-1.5 pb-1.5">
          <InlineReply
            label="Comment"
            busy={locked}
            onSend={(text) => {
              void onAction({ kind: "comment", text: text.trim() }).then((saved) => {
                if (saved) setWriting(false);
              });
            }}
            onCancel={() => setWriting(false)}
          />
        </div>
      ) : (
        comment !== null && (
          <div className="flex items-start gap-2 pr-1.5 pb-1.5 pl-3">
            <p className="min-w-0 flex-1 py-[0.1875rem] text-label whitespace-pre-wrap wrap-anywhere text-fg">
              {comment}
            </p>
            {open && (
              <Button
                variant="ghost"
                size="sm"
                className={ACTION}
                aria-label="Delete comment"
                disabled={locked}
                onClick={() => act({ kind: "delete-comment" })}
              >
                Delete
              </Button>
            )}
          </div>
        )
      )}
      {error !== null && (
        <p role="alert" className="px-3 pb-2 text-label text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
