import {
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { PendingApproval, RespondApprovalInput, UserInputQuestion } from "@scuttle/contracts";
import { motion } from "motion/react";
import { useId, useState } from "react";
import { ComposerStopSlot } from "@/components/home/ComposerSendControls.tsx";
import { SendArrowIcon } from "@/components/home/SendArrowIcon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils";
import { draftAt, isQuestionAnswered, type QuestionFlow } from "./questionModel.ts";
import { QuestionCustomRow, QuestionOptionRow } from "./QuestionOptionRow.tsx";
import { useQuestionFlow } from "./useQuestionFlow.ts";
import { useQuestionStepFade } from "./useQuestionStepFade.ts";

export const questionHint = (input: {
  readonly optionCount: number;
  readonly multi: boolean;
  readonly picked: number;
  readonly custom: boolean;
  readonly isLast: boolean;
}): string => {
  const enter = input.isLast ? "Enter sends" : "Enter for next";
  const own = input.custom ? " + your own" : "";
  if (input.multi && input.picked > 0) return `${input.picked} picked${own} · ${enter}`;
  if (input.custom || input.optionCount === 0) return enter;
  const keys = Math.min(input.optionCount, 9);
  return `${keys === 1 ? "1" : `1–${keys}`} to pick · ${enter}`;
};

function StepProgress({
  questions,
  flow,
  onStep,
}: {
  readonly questions: ReadonlyArray<UserInputQuestion>;
  readonly flow: QuestionFlow;
  readonly onStep: (index: number) => void;
}) {
  return (
    <nav aria-label="Question steps" className="flex shrink-0 items-center">
      {questions.map((item, index) => {
        const answered = isQuestionAnswered(item, draftAt(flow, index));
        const current = index === flow.stepIndex;
        return (
          <button
            key={item.id}
            type="button"
            tabIndex={0}
            aria-label={`Question ${index + 1}${answered ? ", answered" : ""}`}
            aria-current={current ? "step" : undefined}
            onClick={() => onStep(index)}
            className="group flex h-5 cursor-pointer items-center px-0.5 outline-none first:pl-0"
          >
            <span
              className={cn(
                "h-[0.1875rem] w-3.5 rounded-full transition-colors duration-(--dur-hover) group-focus-visible:shadow-focus",
                current && "bg-fg",
                !current && answered && "bg-fg/45",
                !current && !answered && "bg-fg/15 group-hover:bg-fg/30",
              )}
            />
          </button>
        );
      })}
    </nav>
  );
}

interface QuestionWizardProps {
  readonly approval: PendingApproval;
  readonly returnFocusId: string;
  readonly scoped?: boolean;
  readonly onRespond: (approvalId: string, input: RespondApprovalInput) => Promise<void>;
  readonly onStop?: (() => void) | undefined;
}

export function QuestionWizard({
  approval,
  returnFocusId,
  scoped = false,
  onRespond,
  onStop,
}: QuestionWizardProps) {
  const labelId = useId();
  const wizard = useQuestionFlow({ approval, returnFocusId, scoped, onRespond });
  const { questions, question, draft, step, isLast, busy } = wizard;
  const [shownStep, setShownStep] = useState(step);
  const [direction, setDirection] = useState(1);
  if (shownStep !== step) {
    setShownStep(step);
    setDirection(step > shownStep ? 1 : -1);
  }
  useMeasuredHeight(wizard.rootRef, { morphKey: question?.id });
  const stepFade = useQuestionStepFade(step, direction);
  if (question === undefined) return null;

  const total = questions.length;
  const multi = question.multiSelect === true;
  const answered = isQuestionAnswered(question, draft);
  const topic =
    question.header !== undefined && question.header !== question.question ? question.header : null;
  const hint = wizard.waitingForFocus
    ? "Your draft is kept · click here to answer"
    : questionHint({
        optionCount: question.options.length,
        multi,
        picked: draft.selected.length,
        custom: draft.usingCustom,
        isLast,
      });

  return (
    <div
      ref={wizard.rootRef}
      role="group"
      aria-labelledby={`${labelId}-step ${labelId}-prompt`}
      tabIndex={-1}
      data-question-panel=""
      onFocus={wizard.claimKeys}
      onPointerDown={wizard.claimKeys}
      className="@container/question flex min-h-0 flex-col outline-none"
    >
      <header className="flex shrink-0 items-center gap-2 px-3.5 pt-2.5 pb-1">
        <span className="shrink-0 text-meta font-medium text-fg-muted">Needs you</span>
        {total > 1 && (
          <StepProgress questions={questions} flow={wizard.flow} onStep={wizard.moveTo} />
        )}
        <span className="shrink-0 text-meta text-fg-muted tabular-nums">
          {total > 1 ? (
            <>
              <span id={`${labelId}-step`} className="sr-only">
                {`Question ${step + 1} of ${total}`}
              </span>
              <span aria-hidden>{`${step + 1} of ${total}`}</span>
            </>
          ) : (
            <span id={`${labelId}-step`} className="sr-only">
              Question
            </span>
          )}
        </span>
        {topic !== null && (
          <span className="min-w-0 truncate rounded-chip bg-(--wash) px-1.5 text-meta leading-5 text-fg-muted">
            {topic}
          </span>
        )}
        <span className="flex-1" />
        {total > 1 &&
          ([-1, 1] as const).map((delta) => (
            <Button
              key={delta}
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={delta < 0 ? "Previous question" : "Next question"}
              disabled={delta < 0 ? step === 0 : isLast}
              onClick={() => wizard.moveTo(step + delta)}
            >
              <Icon icon={delta < 0 ? ChevronLeftIcon : ChevronRightIcon} />
            </Button>
          ))}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Dismiss question"
          tooltip="Dismiss"
          disabled={busy}
          onClick={wizard.skip}
        >
          <Icon icon={XIcon} />
        </Button>
      </header>

      <div className="scrollbar-none relative flex min-h-20 flex-col overflow-y-auto">
        <motion.div
          ref={stepFade.liveRef}
          data-question-step=""
          style={stepFade.style}
          className="flex min-h-0 flex-col"
        >
          <p className="shrink-0 px-3.5 text-title font-medium break-words text-fg">
            <span id={`${labelId}-prompt`}>{question.question}</span>
            {multi && <span className="ml-2 text-label font-normal text-fg-muted">Pick any</span>}
          </p>
          {question.options.length > 0 && (
            <div
              role={multi ? "group" : "radiogroup"}
              aria-label={question.question}
              className="scrollbar-none mx-0.5 mt-1.5 flex max-h-[min(16rem,40dvh)] min-h-11 flex-col gap-px overflow-y-auto p-0.5"
            >
              {question.options.map((option, index) => (
                <QuestionOptionRow
                  key={index}
                  option={option}
                  index={index}
                  multi={multi}
                  selected={draft.selected.includes(option.id)}
                  flashing={wizard.flash === option.id}
                  disabled={busy}
                  onPick={() => wizard.pick(index)}
                />
              ))}
            </div>
          )}
        </motion.div>
        <motion.div
          ref={stepFade.ghostHostRef}
          data-question-step=""
          aria-hidden
          inert
          style={stepFade.ghostStyle}
          className="pointer-events-none absolute inset-x-0 top-0"
        />
        {question.allowCustom !== false && (
          <div className={cn("shrink-0 px-1 pt-1", question.options.length === 0 && "mt-1")}>
            <QuestionCustomRow
              text={draft.customText}
              chosen={draft.usingCustom}
              multi={multi}
              disabled={busy}
              placeholder={
                question.options.length > 0 ? "Or type your own answer" : "Type your answer"
              }
              onChange={wizard.typeCustom}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (event.metaKey || event.ctrlKey) wizard.submit();
                  else wizard.advance();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  wizard.focusRoot();
                }
              }}
            />
          </div>
        )}
      </div>

      <footer className="mt-1 flex shrink-0 items-center gap-2 px-3.5 pb-2.5 pointer-coarse:gap-4">
        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={wizard.skip}>
          Dismiss
          <kbd
            aria-hidden
            className="font-mono text-[0.6875rem] text-fg-faint @max-md/question:hidden"
          >
            Esc
          </kbd>
        </Button>
        {wizard.error !== null ? (
          <span role="alert" className="min-w-0 flex-1 truncate text-label text-danger">
            {wizard.error}
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-meta text-fg-muted">{hint}</span>
        )}
        {onStop !== undefined && <ComposerStopSlot onStop={onStop} />}
        <Button
          ref={wizard.submitRef}
          type="button"
          variant={(isLast ? wizard.ready : answered) ? "primary" : "secondary"}
          size="dialog"
          morphWidth={false}
          disabled={busy || (isLast && !wizard.ready)}
          onClick={wizard.advance}
          className="gap-1 pr-2 font-medium"
        >
          {isLast ? (total > 1 ? "Send answers" : "Send answer") : "Next"}
          {isLast ? <SendArrowIcon /> : <Icon icon={ChevronRightIcon} />}
        </Button>
      </footer>
    </div>
  );
}
