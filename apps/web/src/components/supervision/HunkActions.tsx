import { useState } from "react";
import { InlineReply } from "@/components/inbox/InlineReply.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { type DiffHunk, hunkRerollPrompt } from "./diffHunks.ts";

export type HunkState = "open" | "kept" | "rejected" | "rerolling";

interface HunkActionsProps {
  readonly hunk: DiffHunk;
  readonly state: HunkState;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onKeep: (hunk: DiffHunk) => void;
  readonly onReject: (hunk: DiffHunk) => void;
  /** Clears a verdict, so a mistaken one can be taken back. */
  readonly onReopen: (hunk: DiffHunk) => void;
  /** Sends a message that asks the agent to redo this hunk alone. */
  readonly onReroll: (hunk: DiffHunk, prompt: string) => void;
}

const SETTLED_LABEL: Record<Exclude<HunkState, "open">, string> = {
  kept: "Kept",
  rejected: "Rejected",
  rerolling: "Sent to agent",
};

export function HunkActions({
  hunk,
  state,
  busy = false,
  error = null,
  onKeep,
  onReject,
  onReopen,
  onReroll,
}: HunkActionsProps) {
  const [writing, setWriting] = useState(false);

  return (
    <div
      role="group"
      aria-label={`${hunk.path}, line ${hunk.newStart}`}
      data-hunk-state={state}
      className="flex flex-col px-2 py-1.5 font-sans"
    >
      <div className="flex h-7 items-center justify-end gap-1">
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
            <Button variant="ghost" disabled={busy} onClick={() => onReject(hunk)}>
              Reject
            </Button>
            <Button variant="keycap" disabled={busy} onClick={() => onKeep(hunk)}>
              Keep
            </Button>
          </>
        ) : (
          <>
            <span className="px-1 text-label text-fg-muted">{SETTLED_LABEL[state]}</span>
            {state !== "rerolling" && (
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
            onReroll(hunk, hunkRerollPrompt(hunk, text));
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
