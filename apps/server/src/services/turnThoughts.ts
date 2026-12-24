import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { ActivityId } from "@scuttle/shared/ids";

/**
 * How a lead's turn reaches the user: only through its message tools, while its normal text stays
 * private. `mayStaySilent` marks a turn that can end without a word, so nothing is shown for it.
 */
export interface ToolSpeech {
  readonly mayStaySilent: boolean;
}

interface ActivityLog {
  readonly read: (key: string) => ActivityItem | undefined;
  /** Keeps the item in memory only, for text that grows with every delta. */
  readonly hold: (key: string, item: ActivityItem) => void;
  readonly insert: (key: string, item: ActivityItem) => void;
  readonly publish: (key: string, item: ActivityItem) => void;
}

export const finishActivity = (
  item: ActivityItem,
  status: "completed" | "failed",
  completedAt: string,
): ActivityItem => ({
  ...item,
  status,
  completedAt,
  durationMs: Math.max(0, Date.parse(completedAt) - Date.parse(item.startedAt)),
});

/**
 * The turn's open thought: model reasoning, or a private note, which is a thought whose detail
 * holds the text. Reasoning text lives in the turn's `thinkingText` instead.
 */
export const makeTurnThoughts = (
  turn: Pick<ThreadTurn, "id" | "threadId">,
  activities: ActivityLog,
) => {
  let open: { readonly key: string; readonly isNote: boolean } | null = null;
  let lastNote = "";
  let noteChars = 0;

  const close = () => {
    if (open === null) return;
    const { key } = open;
    open = null;
    const item = activities.read(key);
    if (item?.status !== "running") return;
    activities.publish(key, finishActivity(item, "completed", new Date().toISOString()));
  };

  const ensureOpen = (isNote: boolean): string => {
    if (open?.isNote === isNote) return open.key;
    close();
    const id = ActivityId.make(crypto.randomUUID());
    open = { key: id, isNote };
    if (isNote) lastNote = "";
    activities.insert(id, {
      id,
      turnId: turn.id,
      threadId: turn.threadId,
      kind: "thinking",
      label: "Thought",
      activeLabel: "Thinking",
      status: "running",
      startedAt: new Date().toISOString(),
    });
    return id;
  };

  return {
    think: () => void ensureOpen(false),
    note: (text: string) => {
      if (open?.isNote !== true && text.trim().length === 0) return;
      const key = ensureOpen(true);
      lastNote += text;
      noteChars += text.length;
      const item = activities.read(key);
      if (item) activities.hold(key, { ...item, detail: lastNote });
    },
    close,
    /** Drops the open thought once settlement has finished and stored it. */
    release: () => {
      open = null;
    },
    openKey: () => open?.key ?? null,
    lastNote: () => lastNote,
    noteChars: () => noteChars,
  };
};

/** What a lead wrote to itself in a turn, which the user never saw. */
export const privateNotes = (turn: Pick<ThreadTurn, "activities">): string =>
  turn.activities
    .flatMap((activity) => (activity.kind === "thinking" ? [activity.detail?.trim() ?? ""] : []))
    .filter((note) => note.length > 0)
    .join("\n\n");

/**
 * The reply a finished turn keeps. A lead that sent the user nothing falls back to its last note,
 * so a model that forgets the message tool still answers. A stopped turn never reveals its notes.
 */
export const settledReply = (
  { assistantText, lastNote }: { readonly assistantText: string; readonly lastNote: string },
  finalText: string | undefined,
  speech: ToolSpeech | undefined,
  stopped: boolean,
): string => {
  if (speech === undefined) return assistantText.length > 0 ? assistantText : (finalText ?? "");
  if (assistantText.length > 0 || stopped || speech.mayStaySilent) return assistantText;
  return lastNote.trim() || (finalText?.trim() ?? "");
};
