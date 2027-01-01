import { type ReactNode, useState } from "react";
import { InlineReply } from "@/components/inbox/InlineReply.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils.ts";
import type { DiffHunk } from "./diffHunks.ts";

export type HunkState = "open" | "kept" | "rejected" | "sent";

interface HunkActionsProps {
  readonly hunk: DiffHunk;
  readonly state: HunkState;
  /** Where the hunk sits, shown at the start of the bar. */
  readonly heading?: ReactNode;
  readonly busy?: boolean;
  readonly error?: string | null;
  /** Lines the heading and the note up with the code below. */
  readonly inset?: string;
  readonly onKeep: (hunk: DiffHunk) => void;
  /** Asks the agent to take this hunk out. Nothing here edits the files. */
  readonly onReject: (hunk: DiffHunk) => void;
  readonly onComment: (hunk: DiffHunk, text: string) => void;
  readonly onUndo: (hunk: DiffHunk) => void;
}

const SETTLED_LABEL: Record<Exclude<HunkState, "open">, string> = {
  kept: "Kept",
  rejected: "Rejected",
  sent: "Sent to agent",
};

export function HunkActions({
  hunk,
  state,
  heading,
  busy = false,
  error = null,
  inset,
  onKeep,
  onReject,
  onComment,
  onUndo,
}: HunkActionsProps) {
  const [writing, setWriting] = useState(false);

  return (
    <div
      role="group"
      aria-label={`${hunk.path}, line ${hunk.newStart}`}
      data-hunk-state={state}
      className="font-sans"
    >
      <div className={cn("flex h-8 items-center gap-0.5 pr-1.5", inset)}>
        <span className="mr-2 min-w-0 flex-1 truncate font-mono text-meta text-fg-muted">
          {heading}
        </span>
        {state === "open" ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={writing}
              disabled={busy}
              onClick={() => setWriting(!writing)}
            >
              Comment
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => onReject(hunk)}>
              Reject
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => onKeep(hunk)}>
              Keep
            </Button>
          </>
        ) : (
          <>
            {state !== "sent" && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => onUndo(hunk)}>
                Undo
              </Button>
            )}
            <span className="mr-0.5 flex h-5 items-center rounded-chip bg-fg/6 px-1.5 text-meta text-fg-muted">
              {SETTLED_LABEL[state]}
            </span>
          </>
        )}
      </div>
      {writing && state === "open" && (
        <div className={cn("pr-1.5 pb-2", inset)}>
          <InlineReply
            label="What to change"
            busy={busy}
            onSend={(text) => {
              setWriting(false);
              onComment(hunk, text);
            }}
            onCancel={() => setWriting(false)}
          />
        </div>
      )}
      {error !== null && (
        <p role="alert" className={cn("pr-3 pb-2 text-label text-danger", inset)}>
          {error}
        </p>
      )}
    </div>
  );
}
