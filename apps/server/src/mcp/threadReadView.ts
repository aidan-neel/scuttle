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

export const buildThreadReadTurns = (input: {
  readonly turns: ReadonlyArray<ThreadTurn>;
  readonly questions: ReadonlyArray<AgentDelegationQuestion>;
  readonly compact: boolean;
  readonly includeActivities: "none" | "summary";
  readonly finalReport: (turnId: ThreadTurn["id"]) => string | undefined;
  readonly toolActivityCounts?: ReadonlyMap<string, number> | undefined;
}) =>
  input.turns.map((turn) => {
    const { usage, ...rest } = turn;
    const asked = questionsDuring(turn, input.questions);
    const shared = {
      ...(usage ? { lastCallUsage: usage } : {}),
      ...(asked.length > 0 ? { parentQuestions: asked } : {}),
    };
    if (!input.compact) return { ...rest, ...shared };
    const { activities, approvals: _a, thinkingText: _t, userMessage, ...brief } = rest;
    return {
      ...brief,
      ...shared,
      userMessage: clip(userMessage, PROMPT_LIMIT),
      assistantMessage: input.finalReport(turn.id) ?? turn.assistantMessage,
      activityCount: input.toolActivityCounts?.get(turn.id) ?? toolActivities(activities).length,
      ...(input.includeActivities === "summary" ? summarizeActivities(activities) : {}),
    };
  });
