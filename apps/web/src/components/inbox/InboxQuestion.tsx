import type { RespondApprovalInput } from "@scuttle/contracts";
import { useState } from "react";
import {
  buildRespondInput,
  canSubmitFlow,
  createFlow,
  draftAt,
  goToStep,
  nextUnansweredStep,
  normalizeApprovalQuestions,
  type QuestionFlow,
  setCustomAnswer,
  toggleOption,
  updateDraft,
} from "@/components/thread/questionModel.ts";
import { Button } from "@/components/ui/Button.tsx";
import type { QuestionItem } from "./inboxModel.ts";
import { InlineReply } from "./InlineReply.tsx";
import { optionLabel, recommendedAnswer } from "./questionAnswer.ts";

interface InboxQuestionProps {
  readonly item: QuestionItem;
  readonly busy: boolean;
  readonly writing: boolean;
  /** The row has the keys, so the recommended answer shows the one that picks it. */
  readonly keyed: boolean;
  readonly onWrite: () => void;
  readonly onStopWriting: () => void;
  readonly onAnswer: (input: RespondApprovalInput) => void;
}

/** The agent's question, answered in place. A choice sends at once unless more questions follow. */
export function InboxQuestion({
  item,
  busy,
  writing,
  keyed,
  onWrite,
  onStopWriting,
  onAnswer,
}: InboxQuestionProps) {
  const questions = normalizeApprovalQuestions(item.approval);
  const [flow, setFlow] = useState<QuestionFlow>(() => createFlow(questions));
  const question = questions[flow.stepIndex];
  if (question === undefined) return null;
  const draft = draftAt(flow, flow.stepIndex);
  const recommended = recommendedAnswer(item.approval);

  const advance = (next: QuestionFlow) => {
    const step = nextUnansweredStep(questions, next);
    if (step !== null) setFlow(goToStep(next, step));
    else if (canSubmitFlow(questions, next))
      onAnswer(buildRespondInput(item.approval, questions, next));
  };

  const pick = (optionId: string) => {
    const next = updateDraft(flow, flow.stepIndex, (d) => toggleOption(question, d, optionId));
    if (question.multiSelect === true) setFlow(next);
    else advance(next);
  };

  const send = (text: string) => {
    onStopWriting();
    advance(updateDraft(flow, flow.stepIndex, (d) => setCustomAnswer(question, d, text)));
  };

  return (
    <div data-inbox-question="">
      <p className="mt-0.5 text-label break-words text-fg-secondary">{question.question}</p>
      {writing && question.allowCustom !== false ? (
        <InlineReply label="Your answer" busy={busy} onSend={send} onCancel={onStopWriting} />
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {question.options.map((option) => {
            const chosen = draft.selected.includes(option.id);
            return (
              <Button
                key={option.id}
                variant={chosen || option.id === recommended?.optionId ? "keycap" : "secondary"}
                size="md"
                disabled={busy}
                aria-pressed={question.multiSelect === true ? chosen : undefined}
                title={option.description}
                className="max-w-full"
                onClick={() => pick(option.id)}
              >
                <span className="truncate">{optionLabel(option)}</span>
                {keyed && option.id === recommended?.optionId && (
                  <kbd aria-hidden className="font-sans opacity-55">
                    A
                  </kbd>
                )}
              </Button>
            );
          })}
          {question.multiSelect === true && (
            <Button
              variant="keycap"
              size="md"
              disabled={busy || draft.selected.length === 0}
              onClick={() => advance(flow)}
            >
              Send
            </Button>
          )}
          {question.allowCustom !== false && (
            <Button variant="ghost" size="md" disabled={busy} onClick={onWrite}>
              Write answer
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
