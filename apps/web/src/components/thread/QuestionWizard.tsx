import {
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
} from "@mynaui/icons-react";
import type { PendingApproval, RespondApprovalInput, UserInputQuestion } from "@scuttle/contracts";
import { motion, useReducedMotion } from "motion/react";
import { SendArrowIcon } from "@/components/home/SendArrowIcon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { easeOut } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { draftAt, isQuestionAnswered, type QuestionFlow } from "./questionModel.ts";
import { QuestionOptionRow } from "./QuestionOptionRow.tsx";
import { useQuestionFlow } from "./useQuestionFlow.ts";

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
            aria-label={`Question ${index + 1}${answered ? ", answered" : ""}`}
            aria-current={current ? "step" : undefined}
            onClick={() => onStep(index)}
            className="group flex h-5 cursor-pointer items-center px-0.5 outline-none first:pl-0"
          >
            <span
              className={cn(
                "h-0.5 w-3 rounded-full transition-colors duration-(--dur-hover) group-focus-visible:shadow-focus",
                current || answered ? "bg-primary" : "bg-fg/20 group-hover:bg-fg/35",
                answered && !current && "opacity-60",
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
}

export function QuestionWizard({
  approval,
  returnFocusId,
  scoped = false,
  onRespond,
}: QuestionWizardProps) {
  const still = useReducedMotion() === true;
  const wizard = useQuestionFlow({ approval, returnFocusId, scoped, onRespond });
  const { questions, question, draft, step, isLast, busy } = wizard;
  if (question === undefined) return null;

  const total = questions.length;
  const multi = question.multiSelect === true;
  const answered = isQuestionAnswered(question, draft);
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
      tabIndex={-1}
      data-question-panel=""
      onFocus={wizard.claimKeys}
      onPointerDown={wizard.claimKeys}
      className="flex min-h-0 flex-col outline-none"
    >
      <header className="flex h-9 shrink-0 items-center gap-2 pr-1.5 pl-3.5">
        {total > 1 && (
          <StepProgress questions={questions} flow={wizard.flow} onStep={wizard.moveTo} />
        )}
        <span className="shrink-0 text-label text-fg-secondary">
          {total > 1 ? `Question ${step + 1} of ${total}` : "Question"}
        </span>
        {question.header !== undefined && question.header !== question.question && (
          <span className="min-w-0 truncate text-label text-fg-muted">{question.header}</span>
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
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={wizard.skip}>
          Skip
          <kbd className="font-mono text-[0.6875rem] text-fg-faint">Esc</kbd>
        </Button>
      </header>

      <motion.div
        key={question.id}
        initial={still ? false : { opacity: 0, x: 6 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.14, ease: easeOut }}
        className="scrollbar-none flex min-h-20 flex-col overflow-y-auto"
      >
        <p className="shrink-0 px-3.5 text-[0.9375rem] leading-[1.375rem] font-medium break-words text-fg">
          {question.question}
          {multi && <span className="ml-2 text-label font-normal text-fg-muted">Pick any</span>}
        </p>
        {question.options.length > 0 && (
          <div
            role={multi ? "group" : "radiogroup"}
            aria-label={question.question}
            className="scrollbar-none mx-0.5 mt-1.5 flex max-h-[min(16rem,40dvh)] min-h-14 flex-col gap-0.5 overflow-y-auto p-0.5"
          >
            {question.options.map((option, index) => (
              <QuestionOptionRow
                key={option.id}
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

      <div
        data-question-well=""
        className="mx-1 mt-1 mb-1 shrink-0 rounded-[0.625rem] bg-canvas shadow-[inset_0_0_0_1px_var(--color-edge)] transition-shadow duration-(--dur-hover) focus-within:shadow-[inset_0_0_0_1px_var(--color-edge-strong)]"
      >
        {question.allowCustom !== false && (
          <input
            type="text"
            value={draft.customText}
            disabled={busy}
            aria-label="Custom answer"
            placeholder={
              question.options.length > 0 ? "Or type your own answer" : "Type your answer"
            }
            onChange={(event) => wizard.typeCustom(event.target.value)}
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
            className="block h-10 w-full bg-transparent px-2.5 text-prompt text-fg outline-none placeholder:text-fg-muted disabled:opacity-60"
          />
        )}
        <footer className="flex items-center gap-2 p-1 pl-2.5">
          {wizard.error !== null ? (
            <span role="alert" className="min-w-0 flex-1 truncate text-label text-danger">
              {wizard.error}
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-label text-fg-muted">{hint}</span>
          )}
          <Button
            ref={wizard.submitRef}
            type="button"
            variant={isLast || answered ? "primary" : "secondary"}
            size="dialog"
            disabled={busy || (isLast && !wizard.ready)}
            onClick={wizard.advance}
            className="gap-1 pr-2 font-medium"
          >
            {isLast ? (total > 1 ? "Send answers" : "Send answer") : "Next"}
            {isLast ? <SendArrowIcon /> : <Icon icon={ChevronRightIcon} />}
          </Button>
        </footer>
      </div>
    </div>
  );
}
