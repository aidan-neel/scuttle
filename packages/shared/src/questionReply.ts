export const USER_NOTE_OPEN = "<user_note>";
export const USER_NOTE_CLOSE = "</user_note>";

export interface QuestionReply {
  /** What the waiting worker reads. */
  readonly answer: string;
  /** What the user reads in the lead's thread. */
  readonly userNote?: string;
}

// A tag in backticks is a mention. An unclosed note runs to the end, so it never reaches the worker.
const USER_NOTE = /(?<!`)<user_note>([\s\S]*?)(?:<\/user_note>|$)/g;

/** Splits a lead's reply to a worker's question into the worker's answer and the user's note. */
export const splitQuestionReply = (reply: string): QuestionReply => {
  const notes = [...reply.matchAll(USER_NOTE)].map(([, note = ""]) => note.trim()).filter(Boolean);
  const answer = reply.replace(USER_NOTE, "").trim();
  return notes.length > 0 ? { answer, userNote: notes.join("\n\n") } : { answer };
};
