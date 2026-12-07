export const CHARS_PER_TOKEN = 4;
export const DEFAULT_SYSTEM_CHARS = 48_000;

export const charsToTokens = (chars: number): number => Math.ceil(chars / CHARS_PER_TOKEN);

/** The parts of a stored turn that were in the model's context. */
export interface EstimableTurn {
  readonly sessionEpoch?: number | undefined;
  readonly userMessage: string;
  readonly assistantMessage: string;
  readonly thinkingText: string;
  readonly activities: ReadonlyArray<{ readonly label: string; readonly detail?: string }>;
  readonly approvals: ReadonlyArray<{
    readonly title: string;
    readonly description?: string;
    readonly command?: string;
  }>;
}

export const turnToolChars = (turn: EstimableTurn): number => {
  const activities = turn.activities.reduce(
    (sum, activity) => sum + activity.label.length + (activity.detail?.length ?? 0),
    0,
  );
  const approvals = turn.approvals.reduce(
    (sum, approval) =>
      sum +
      approval.title.length +
      (approval.description?.length ?? 0) +
      (approval.command?.length ?? 0),
    0,
  );

  return activities + approvals;
};

export const turnConversationChars = (turn: EstimableTurn): number =>
  turn.userMessage.length + turn.assistantMessage.length + turn.thinkingText.length;

/**
 * A floor for a session's occupancy when its provider reports no usage: the system prompt, the
 * handoff it started from, and every stored turn of the epoch.
 */
export const estimateEpochContextTokens = (input: {
  readonly turns: ReadonlyArray<EstimableTurn>;
  readonly sessionEpoch: number;
  readonly activeSummary?: string | undefined;
}): number => {
  let chars = DEFAULT_SYSTEM_CHARS + (input.activeSummary?.trim().length ?? 0);
  for (const turn of input.turns) {
    if ((turn.sessionEpoch ?? 0) !== input.sessionEpoch) continue;
    chars += turnToolChars(turn) + turnConversationChars(turn);
  }

  return charsToTokens(chars);
};
