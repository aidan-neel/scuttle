export interface AnsweredQuestions {
  readonly questions?: ReadonlyArray<{ readonly id: string; readonly question: string }>;
  readonly answers?: Readonly<Record<string, string | ReadonlyArray<string>>>;
  readonly dismissed?: boolean | undefined;
}

const SKIPPED = "Skipped";

const answerText = (answer: string | ReadonlyArray<string> | undefined): string => {
  const text = (typeof answer === "string" ? answer : (answer ?? []).join(", ")).trim();
  return text || SKIPPED;
};

const formatCard = ({ questions = [], answers = {}, dismissed }: AnsweredQuestions): string =>
  questions
    .map(
      ({ id, question }) => `${question.trim()}\n${dismissed ? SKIPPED : answerText(answers[id])}`,
    )
    .join("\n\n");

/** The message that carries answers back to the agent. Each question is followed by its answer. */
export const formatQuestionAnswers = (cards: ReadonlyArray<AnsweredQuestions>): string =>
  cards.map(formatCard).filter(Boolean).join("\n\n");

/** Whether a message says nothing beyond the answers these cards already show. */
export const isQuestionAnswers = (
  message: string,
  cards: ReadonlyArray<AnsweredQuestions>,
): boolean => {
  let rest = message.trim();
  if (!rest) return false;
  for (const card of cards) {
    const text = formatCard(card);
    if (text && (rest === text || rest.startsWith(`${text}\n\n`))) {
      rest = rest.slice(text.length).trimStart();
    }
  }
  return rest === "";
};
