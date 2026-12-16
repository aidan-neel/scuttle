import type { AgentDelegationQuestion, ThreadTurn } from "@scuttle/contracts";

const PROMPT_LIMIT = 280;
const EXCHANGE_LIMIT = 400;
const ACTIVITY_DETAIL_LIMIT = 160;
const ACTIVITY_LIMIT = 50;

const clip = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 3)}...` : text;

const questionsDuring = (turn: ThreadTurn, questions: ReadonlyArray<AgentDelegationQuestion>) =>
  questions
    .filter(
      (q) =>
        q.createdAt >= turn.startedAt &&
        (turn.completedAt === undefined || q.createdAt <= turn.completedAt),
    )
    .map((q) => ({
      kind: q.kind,
      question: clip(q.question, EXCHANGE_LIMIT),
      status: q.status,
      ...(q.answer !== undefined ? { answer: clip(q.answer, EXCHANGE_LIMIT) } : {}),
      askedAt: q.createdAt,
      ...(q.answeredAt !== undefined ? { answeredAt: q.answeredAt } : {}),
    }));

const toolActivities = (activities: ThreadTurn["activities"]) =>
  activities.filter((a) => a.kind !== "thinking");

const summarizeActivities = (activities: ThreadTurn["activities"]) => {
  const calls = toolActivities(activities);
  const omitted = calls.length - ACTIVITY_LIMIT;
  return {
    activities: calls.slice(-ACTIVITY_LIMIT).map((a) => ({
      kind: a.kind,
      label: a.label,
      status: a.status,
      ...(a.detail ? { detail: clip(a.detail, ACTIVITY_DETAIL_LIMIT) } : {}),
    })),
    ...(omitted > 0 ? { omittedActivityCount: omitted } : {}),
  };
};

interface TextWindowFlags {
  readonly userTruncated?: boolean;
  readonly assistantTruncated?: boolean;
  readonly textTruncated?: boolean;
  readonly nextTextOffset?: number;
}

const applyTextWindow = <
  T extends { readonly userMessage: string; readonly assistantMessage: string },
>(
  turn: T,
  maxChars: number | undefined,
  textOffset: number,
): T & TextWindowFlags => {
  if (maxChars === undefined) return turn;
  const offset = Math.max(0, textOffset);
  const userStart = Math.min(offset, turn.userMessage.length);
  const assistantStart = Math.min(offset, turn.assistantMessage.length);
  const userMessage = turn.userMessage.slice(userStart, userStart + maxChars);
  const assistantMessage = turn.assistantMessage.slice(assistantStart, assistantStart + maxChars);
  const userTruncated = userStart + maxChars < turn.userMessage.length;
  const assistantTruncated = assistantStart + maxChars < turn.assistantMessage.length;
  const truncated = userTruncated || assistantTruncated;
  return {
    ...turn,
    userMessage,
    assistantMessage,
    ...(userTruncated ? { userTruncated: true } : {}),
    ...(assistantTruncated ? { assistantTruncated: true } : {}),
    ...(truncated ? { textTruncated: true, nextTextOffset: offset + maxChars } : {}),
  };
};

export const buildThreadReadTurns = (input: {
  readonly turns: ReadonlyArray<ThreadTurn & { readonly position?: number }>;
  readonly questions: ReadonlyArray<AgentDelegationQuestion>;
  readonly compact: boolean;
  readonly includeActivities: "none" | "summary";
  readonly view?: "messages" | "activity" | undefined;
  readonly maxCharsPerTurn?: number | undefined;
  readonly textOffset?: number | undefined;
  readonly positions?: ReadonlyMap<string, number> | undefined;
  readonly finalReport: (turnId: ThreadTurn["id"]) => string | undefined;
  readonly toolActivityCounts?: ReadonlyMap<string, number> | undefined;
}) =>
  input.turns.map((turn) => {
    const { usage, ...rest } = turn;
    const asked = questionsDuring(turn, input.questions);
    const position = input.positions?.get(turn.id) ?? turn.position;
    const shared = {
      ...(position === undefined ? {} : { position }),
      ...(usage ? { lastCallUsage: usage } : {}),
      ...(asked.length > 0 ? { parentQuestions: asked } : {}),
    };
    const textOffset = input.textOffset ?? 0;

    if (input.view === "activity") {
      return applyTextWindow({ ...rest, ...shared }, input.maxCharsPerTurn, textOffset);
    }

    if (input.view === "messages") {
      const { activities, approvals: _a, thinkingText: _t, ...conversation } = rest;
      const clean = {
        ...conversation,
        ...shared,
        activityCount: input.toolActivityCounts?.get(turn.id) ?? toolActivities(activities).length,
        ...(input.includeActivities === "summary" ? summarizeActivities(activities) : {}),
      };
      return applyTextWindow(clean, input.maxCharsPerTurn, textOffset);
    }

    if (!input.compact) {
      return applyTextWindow({ ...rest, ...shared }, input.maxCharsPerTurn, textOffset);
    }

    const { activities, approvals: _a, thinkingText: _t, userMessage, ...brief } = rest;
    const compactTurn = {
      ...brief,
      ...shared,
      userMessage: clip(userMessage, PROMPT_LIMIT),
      assistantMessage: input.finalReport(turn.id) ?? turn.assistantMessage,
      activityCount: input.toolActivityCounts?.get(turn.id) ?? toolActivities(activities).length,
      ...(input.includeActivities === "summary" ? summarizeActivities(activities) : {}),
    };
    return applyTextWindow(compactTurn, input.maxCharsPerTurn, textOffset);
  });
