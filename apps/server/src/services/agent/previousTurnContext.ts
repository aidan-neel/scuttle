import type { Database } from "bun:sqlite";
import { RESTART_ERROR } from "./agentMaintenanceStore.ts";
import { inertTags } from "./agentText.ts";

const EXCERPT_CHARS = 600;

interface PreviousTurnRow {
  readonly status: string;
  readonly error: string | null;
  readonly assistant_message: string;
}

const readPreviousTurn = (
  db: Database,
  threadId: string,
  sessionEpoch: number,
): PreviousTurnRow | null =>
  db
    .query<PreviousTurnRow, [string, number]>(
      `SELECT status, error, assistant_message FROM turns
       WHERE thread_id = ? AND session_epoch = ? AND status != 'running'
       ORDER BY seq DESC LIMIT 1`,
    )
    .get(threadId, sessionEpoch);

const describeEnding = (turn: PreviousTurnRow): string => {
  if (turn.status === "failed")
    return `Your previous turn failed${turn.error ? `: ${turn.error}` : ""}.`;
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

/** Explains a cut-off previous turn, whose transcript the provider may close with a placeholder reply. */
export const formatPreviousTurnInterruption = (
  db: Database,
  threadId: string,
  sessionEpoch: number,
): string => {
  const previous = readPreviousTurn(db, threadId, sessionEpoch);
  if (previous === null || (previous.status !== "interrupted" && previous.status !== "failed"))
    return "";
  return [
    "<scuttle_previous_turn_interrupted>",
    describeEnding(previous),
    ...formatExcerpt(previous.assistant_message),
    'A "No response requested." reply in your history was added by the interruption. You did not choose to skip answering, so do not apologize for it. Pick up from where the reply stopped if the user still needs it.',
    "</scuttle_previous_turn_interrupted>",
  ].join("\n");
};
