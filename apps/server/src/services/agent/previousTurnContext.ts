import type { Database } from "bun:sqlite";
import { RESTART_ERROR } from "./agentMaintenanceStore.ts";
import { readAgentByPrimaryThreadId } from "./agentStore.ts";
import { inertTags, truncate } from "./agentText.ts";
import { formatDelegationMention, listDelegationsByParentThread } from "./agentWorkStore.ts";

const EXCERPT_CHARS = 600;
const MAX_STEPS = 8;

interface PreviousTurnRow {
  readonly id: string;
  readonly status: string;
  readonly error: string | null;
  readonly assistant_message: string;
  readonly started_at: string;
  readonly completed_at: string | null;
}

// The new turn's row is already written. A turn it replaces is still running, because its run only
// settles once the new turn has launched.
const readPreviousTurn = (
  db: Database,
  threadId: string,
  sessionEpoch: number,
): PreviousTurnRow | null =>
  db
    .query<PreviousTurnRow, [string, number]>(
      `SELECT id, status, error, assistant_message, started_at, completed_at FROM turns
       WHERE thread_id = ?1 AND session_epoch = ?2
         AND seq < (SELECT MAX(seq) FROM turns WHERE thread_id = ?1)
       ORDER BY seq DESC LIMIT 1`,
    )
    .get(threadId, sessionEpoch);

const describeEnding = (turn: PreviousTurnRow): string => {
  if (turn.status === "failed")
    return `Your previous turn failed${turn.error ? `: ${turn.error}` : ""}.`;
  if (turn.status === "running")
    return "Your previous turn was stopped partway by the new message below.";
  return turn.error === RESTART_ERROR
    ? "Your previous turn was cut off when Scuttle restarted."
    : "Your previous turn was stopped mid-response.";
};

const formatExcerpt = (text: string): ReadonlyArray<string> => {
  const streamed = text.trim();
  if (streamed.length === 0) return ["Nothing from it reached the user."];
  const excerpt =
    streamed.length <= EXCERPT_CHARS ? streamed : `...${streamed.slice(-EXCERPT_CHARS)}`;
  return [
    `The user saw this much of it (${streamed.length} characters, ending where it stopped):`,
    inertTags(excerpt),
  ];
};

const startedWorkers = (db: Database, threadId: string, turn: PreviousTurnRow) =>
  listDelegationsByParentThread(db, threadId)
    .filter((d) => d.createdAt >= turn.started_at)
    .filter((d) => turn.completed_at === null || d.createdAt <= turn.completed_at)
    .toReversed()
    .map((d) => `- Started ${formatDelegationMention(d)} on the ${d.role} role.`);

// Settling an interrupted turn marks the steps it cut off as completed, at the turn's own end time.
// A step that finished in that same millisecond is left out too, which only costs a recheck.
const finishedSteps = (db: Database, turn: PreviousTurnRow) =>
  db
    .query<{ readonly label: string }, [string, string | null, number]>(
      `SELECT label FROM activities
       WHERE turn_id = ? AND kind NOT IN ('thinking', 'compaction') AND status = 'completed'
         AND completed_at IS NOT ?
       ORDER BY seq ASC LIMIT ?`,
    )
    .all(turn.id, turn.completed_at, MAX_STEPS)
    .map((row) => `- ${inertTags(truncate(row.label, 160))}`);

const formatUnsentNotes = (db: Database, turnId: string): ReadonlyArray<string> => {
  const notes = db
    .query<{ readonly detail: string }, [string]>(
      `SELECT detail FROM activities
       WHERE turn_id = ? AND kind = 'thinking' AND detail IS NOT NULL ORDER BY seq ASC`,
    )
    .all(turnId)
    .map((row) => row.detail.trim())
    .filter((note) => note.length > 0)
    .join("\n\n");
  if (notes.length === 0) return [];
  return [
    "Your private notes from it, which the user never saw:",
    inertTags(notes.length <= EXCERPT_CHARS ? notes : `...${notes.slice(-EXCERPT_CHARS)}`),
  ];
};

// Steps only help a bot finish its report; a plain thread's excerpt already says where it stopped.
const formatDoneWork = (db: Database, threadId: string, turn: PreviousTurnRow) => {
  const workers = startedWorkers(db, threadId, turn);
  const isBot = readAgentByPrimaryThreadId(db, threadId) !== null;
  const steps = isBot ? finishedSteps(db, turn) : [];
  const stepLines = steps.length > 0 ? ["Steps that finished before it stopped:", ...steps] : [];
  if (workers.length === 0) return stepLines;
  return [
    "Before it stopped, you started these workers, and the user has not seen a report of them:",
    ...workers,
    ...stepLines,
    "Open your next reply with the report they missed: name each worker above with its link and what it is doing, then answer their new message.",
  ];
};

/** Explains a cut-off previous turn, whose transcript the provider may close with a placeholder reply. */
export const formatPreviousTurnInterruption = (
  db: Database,
  threadId: string,
  sessionEpoch: number,
): string => {
  const previous = readPreviousTurn(db, threadId, sessionEpoch);
  if (previous === null || previous.status === "completed") return "";
  return [
    "<scuttle_previous_turn_interrupted>",
    describeEnding(previous),
    ...formatExcerpt(previous.assistant_message),
    ...formatUnsentNotes(db, previous.id),
    ...formatDoneWork(db, threadId, previous),
    'A "No response requested." reply in your history was added by the interruption. You did not choose to skip answering, so do not apologize for it. Pick up from where the reply stopped if the user still needs it.',
    "</scuttle_previous_turn_interrupted>",
  ].join("\n");
};
