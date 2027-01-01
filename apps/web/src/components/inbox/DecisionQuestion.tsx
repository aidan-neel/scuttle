import type { RespondApprovalInput } from "@scuttle/contracts";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import {
  buildRespondInput,
  canSubmitFlow,
  createFlow,
  draftAt,
  goToStep,
  isQuestionAnswered,
  nextUnansweredStep,
  normalizeApprovalQuestions,
  type QuestionFlow,
  setCustomAnswer,
  toggleOption,
  updateDraft,
} from "@/components/thread/questionModel.ts";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils.ts";
import type { QuestionItem } from "./inboxModel.ts";
import { optionLabel, recommendedAnswer } from "./questionAnswer.ts";

const PILL =
  "flex min-h-8 max-w-full cursor-pointer items-center gap-2 rounded-control px-3 py-1.5 text-left text-body outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus disabled:cursor-default disabled:opacity-50";

/** The agent's question with its choices and a free answer. Nothing leaves until Send. */
export function DecisionQuestion({
  item,
  busy,
  onAnswer,
  children,
}: {
  readonly item: QuestionItem;
  readonly busy: boolean;
  readonly onAnswer: (input: RespondApprovalInput) => void;
  /** Lays out the body, and the button that sends the answer. */
  readonly children: (body: ReactNode, send: ReactNode) => ReactNode;
}) {
  const questions = normalizeApprovalQuestions(item.approval);
  const [flow, setFlow] = useState<QuestionFlow>(() => createFlow(questions));
  const question = questions[flow.stepIndex];
  if (question === undefined) return children(null, null);

  const draft = draftAt(flow, flow.stepIndex);
  const recommended = recommendedAnswer(item.approval);
  const answered = isQuestionAnswered(question, draft);
  const ready = canSubmitFlow(questions, flow);

  const advance = () => {
    if (busy || !answered) return;
    if (ready) {
      onAnswer(buildRespondInput(item.approval, questions, flow));
      return;
    }
    const step = nextUnansweredStep(questions, flow);
    if (step !== null) setFlow(goToStep(flow, step));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    advance();
  };

  return children(
    <div data-decision-question="" className="flex flex-col gap-4">
      <div className="flex items-baseline gap-3">
        <p className="min-w-0 flex-1 text-body leading-[1.55] break-words text-fg">
          {question.question}
        </p>
        {questions.length > 1 && (
          <span className="shrink-0 text-label text-fg-muted tabular-nums">
            {flow.stepIndex + 1} of {questions.length}
          </span>
        )}
      </div>
      {question.options.length > 0 && (
        <div
          role={question.multiSelect === true ? "group" : "radiogroup"}
          aria-label={question.question}
          className="flex flex-wrap gap-1.5"
        >
          {question.options.map((option) => {
            const chosen = draft.selected.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                tabIndex={0}
                role={question.multiSelect === true ? "checkbox" : "radio"}
                aria-checked={chosen}
                disabled={busy}
                title={option.description}
                onClick={() =>
                  setFlow(
                    updateDraft(flow, flow.stepIndex, (d) => toggleOption(question, d, option.id)),
                  )
                }
                className={cn(PILL, chosen ? "bg-fg text-canvas" : "bg-fg/6 text-fg hover:bg-fg/9")}
              >
                <span className="min-w-0 break-words">{optionLabel(option)}</span>
                {option.id === recommended?.optionId && (
                  <span className={cn("text-label", chosen ? "opacity-60" : "text-fg-muted")}>
                    Recommended
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {question.allowCustom !== false && (
        <textarea
          key={question.id}
          rows={2}
          value={draft.customText}
          aria-label="Your answer"
          placeholder="Write an answer"
          disabled={busy}
          onChange={(event) =>
            setFlow(
              updateDraft(flow, flow.stepIndex, (d) =>
                setCustomAnswer(question, d, event.target.value),
              ),
            )
          }
          onKeyDown={onKeyDown}
          className="field-sizing-content max-h-40 min-h-16 w-full resize-none rounded-card bg-fg/4 px-3.5 py-3 text-body text-fg outline-none placeholder:text-fg-faint focus:shadow-[inset_0_0_0_0.5px_var(--color-edge-strong)]"
        />
      )}
    </div>,
    <Button
      variant="keycap"
      size="dialog"
      disabled={busy || !answered}
      onClick={advance}
      morphWidth={false}
    >
      {ready || questions.length === 1 ? "Send answer" : "Next"}
    </Button>,
  );
}
