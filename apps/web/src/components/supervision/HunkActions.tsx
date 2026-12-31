import { type ReactNode, useState } from "react";
import { InlineReply } from "@/components/inbox/InlineReply.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { type DiffHunk, hunkRejectPrompt, hunkRerollPrompt } from "./diffHunks.ts";

export type HunkState = "open" | "kept" | "sent";

interface HunkActionsProps {
  readonly hunk: DiffHunk;
  readonly state: HunkState;
  /** Where the hunk sits, shown at the start of the row. */
  readonly heading?: ReactNode;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onKeep: (hunk: DiffHunk) => void;
  /** Clears a verdict, so a mistaken one can be taken back. */
  readonly onReopen: (hunk: DiffHunk) => void;
  /** Asks the agent to take this hunk out or redo it. Nothing here edits the files. */
  readonly onSend: (hunk: DiffHunk, prompt: string) => void;
}

const SETTLED_LABEL: Record<Exclude<HunkState, "open">, string> = {
  kept: "Kept",
  sent: "Sent to agent",
};

export function HunkActions({
  hunk,
  state,
  heading,
  busy = false,
  error = null,
  onKeep,
  onReopen,
  onSend,
}: HunkActionsProps) {
  const [writing, setWriting] = useState(false);

  return (
    <div
      role="group"
      aria-label={`${hunk.path}, line ${hunk.newStart}`}
      data-hunk-state={state}
      className="flex flex-col px-2 py-1.5 font-sans"
    >
      <div className="flex h-7 items-center gap-1">
        <span className="min-w-0 flex-1 truncate font-mono text-fg-muted">{heading}</span>
        {state === "open" ? (
          <>
            <Button
              variant="ghost"
              aria-pressed={writing}
              disabled={busy}
              onClick={() => setWriting(!writing)}
            >
              Comment
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => onSend(hunk, hunkRejectPrompt(hunk))}
            >
              Reject
            </Button>
            <Button variant="keycap" disabled={busy} onClick={() => onKeep(hunk)}>
              Keep
            </Button>
          </>
        ) : (
          <>
            <span className="px-1 text-label text-fg-muted">{SETTLED_LABEL[state]}</span>
            {state === "kept" && (
              <Button variant="ghost" disabled={busy} onClick={() => onReopen(hunk)}>
                Undo
              </Button>
            )}
          </>
        )}
      </div>
      {writing && state === "open" && (
        <InlineReply
          label="What to change"
          busy={busy}
          onSend={(text) => {
            setWriting(false);
            onSend(hunk, hunkRerollPrompt(hunk, text));
          }}
          onCancel={() => setWriting(false)}
        />
      )}
      {error !== null && (
        <p role="alert" className="mt-1 text-right text-label text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
