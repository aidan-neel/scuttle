import { describeApiError } from "@scuttle/client-runtime";
import type { PendingApproval, RespondApprovalInput, UserInputQuestion } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { forgetQuestionDraft, readQuestionDraft, saveQuestionDraft } from "./questionDrafts.ts";
import {
  buildRespondInput,
  canSubmitFlow,
  createFlow,
  draftAt,
  goToStep,
  nextUnansweredStep,
  normalizeApprovalQuestions,
  setCustomAnswer,
  toggleOption,
  updateDraft,
} from "./questionModel.ts";

const ADVANCE_DELAY_MS = 140;

export type QuestionKeyAction =
  | { readonly kind: "pick"; readonly index: number }
  | { readonly kind: "step"; readonly delta: 1 | -1 }
  | { readonly kind: "advance" }
  | { readonly kind: "dismiss" };

type KeyFlag = "repeat" | "modified" | "composing" | "editable" | "interactive" | "foreign";
export type QuestionKeyInput = { readonly key: string } & Readonly<Record<KeyFlag, boolean>>;

export const questionKeyAction = (input: QuestionKeyInput): QuestionKeyAction | null => {
  if (input.composing || input.editable || input.foreign || input.modified) return null;
  if (input.key === "Escape") return { kind: "dismiss" };
  if (input.key === "Enter") return input.interactive ? null : { kind: "advance" };
  if (input.key === "ArrowLeft") return { kind: "step", delta: -1 };
  if (input.key === "ArrowRight") return { kind: "step", delta: 1 };
  if (!input.repeat && /^[1-9]$/.test(input.key))
    return { kind: "pick", index: Number(input.key) - 1 };
  return null;
};

const OPTION_ROW = "[role=radio],[role=checkbox]";

const OVERLAY = "[role=dialog],[role=alertdialog],[role=menu],[role=listbox]";

// A question that lands mid-sentence must not read the next digit typed as a pick.
export const shouldClaimKeys = (active: Element | null): boolean => {
  if (!(active instanceof HTMLElement) || active === document.body) return true;
  if (active.closest(OVERLAY) !== null) return false;
  const typing = active.isContentEditable || active.closest("input,textarea,select") !== null;
  const text = active instanceof HTMLInputElement ? active.value : (active.textContent ?? "");
  return !typing || text.trim().length === 0;
};

const describeKeyEvent = (
  event: KeyboardEvent,
  root: HTMLElement | null,
  scoped: boolean,
): QuestionKeyInput => {
  const target = event.target instanceof HTMLElement ? event.target : null;
  const overlay = target?.closest(OVERLAY);
  const panel = target?.closest("[data-question-panel]") ?? null;
  return {
    key: event.key,
    repeat: event.repeat,
    modified: event.ctrlKey || event.metaKey || event.altKey,
    composing: event.isComposing,
    editable:
      target !== null &&
      (target.isContentEditable || target.closest("input,textarea,select") !== null),
    interactive: target?.closest("button,a,[role=button]") != null,
    foreign:
      (overlay != null && !(root?.contains(overlay) ?? false)) ||
      (panel === null ? scoped : panel !== root),
  };
};

const restoreFlow = (approvalId: string, questions: ReadonlyArray<UserInputQuestion>) => {
  const saved = readQuestionDraft(approvalId);

  return saved?.drafts.length === questions.length ? saved : createFlow(questions);
};

interface QuestionFlowInput {
  readonly approval: PendingApproval;
  readonly returnFocusId: string;
  readonly scoped: boolean;
  readonly onRespond: (approvalId: string, input: RespondApprovalInput) => Promise<void>;
}

export function useQuestionFlow({ approval, returnFocusId, scoped, onRespond }: QuestionFlowInput) {
  const questions = normalizeApprovalQuestions(approval);
  const [flow, setFlow] = useState(() => restoreFlow(approval.id, questions));
  const [flash, setFlash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimsKeys, setClaimsKeys] = useState(
    () => !scoped && (typeof document === "undefined" || shouldClaimKeys(document.activeElement)),
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const submitRef = useRef<HTMLButtonElement | null>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusSubmitWhenReady = useRef(false);

  const step = flow.stepIndex;
  const question = questions[step];
  const isLast = step === questions.length - 1;
  const ready = canSubmitFlow(questions, flow);

  const cancelAdvance = () => {
    if (advanceTimer.current !== null) clearTimeout(advanceTimer.current);
    advanceTimer.current = null;
    setFlash(null);
  };

  const respond = (input: RespondApprovalInput) => {
    if (busy) return;
    cancelAdvance();
    setBusy(true);
    setError(null);
    void onRespond(approval.id, input).then(
      () => {
        forgetQuestionDraft(approval.id);
        const active = document.activeElement;
        if (active === null || active === document.body || rootRef.current?.contains(active)) {
          document.getElementById(returnFocusId)?.focus({ preventScroll: true });
        }
      },
      (cause: unknown) => {
        setError(describeApiError(cause, "Could not send your answer."));
        setBusy(false);
      },
    );
  };

  // Option rows are keyed by slot, so a focused row would carry focus into the next question.
  const releaseOptionFocus = () => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.matches(OPTION_ROW)) return;
    if (rootRef.current?.contains(active)) rootRef.current.focus({ preventScroll: true });
  };

  const moveTo = (index: number) => {
    cancelAdvance();
    releaseOptionFocus();
    const active = document.activeElement;
    const leavingField = active instanceof HTMLInputElement && rootRef.current?.contains(active);
    const pickable =
      (questions[index]?.options.length ?? 0) > 0 &&
      draftAt(flow, index).customText.trim().length === 0;
    if (leavingField && pickable) rootRef.current?.focus({ preventScroll: true });
    setFlow((prev) => goToStep(prev, index));
  };

  const submit = () => {
    if (ready) {
      respond(buildRespondInput(approval, questions, flow));
      return;
    }
    const missing = nextUnansweredStep(questions, { ...flow, stepIndex: -1 });
    if (missing !== null) moveTo(missing);
  };

  const pick = (index: number) => {
    const option = question?.options[index];
    if (question === undefined || option === undefined || busy) return;
    cancelAdvance();
    const picked = updateDraft(flow, step, (current) => toggleOption(question, current, option.id));
    setFlow(picked);
    if (question.multiSelect === true) return;
    if (nextUnansweredStep(questions, picked) === null) {
      focusSubmitWhenReady.current = true;
      return;
    }
    setFlash(option.id);
    advanceTimer.current = setTimeout(() => {
      advanceTimer.current = null;
      setFlash(null);
      releaseOptionFocus();
      setFlow((prev) => {
        const target = nextUnansweredStep(questions, prev);
        return target === null ? prev : goToStep(prev, target);
      });
    }, ADVANCE_DELAY_MS);
  };

  const advance = () => {
    if (isLast) submit();
    else moveTo(step + 1);
  };

  const skip = () => respond({ dismissed: true });

  const typeCustom = (text: string) => {
    if (question === undefined) return;
    cancelAdvance();
    setFlow((prev) =>
      updateDraft(prev, step, (current) => setCustomAnswer(question, current, text)),
    );
  };

  const run = (action: QuestionKeyAction) => {
    if (action.kind === "pick") pick(action.index);
    else if (action.kind === "step") moveTo(step + action.delta);
    else if (action.kind === "advance") advance();
    else skip();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || busy || rootRef.current?.closest("[inert]") != null) return;
      const input = describeKeyEvent(event, rootRef.current, scoped || !claimsKeys);
      const action = questionKeyAction(input);
      if (action === null) return;
      event.preventDefault();
      run(action);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  useEffect(() => saveQuestionDraft(approval.id, flow), [approval.id, flow]);

  useEffect(() => {
    if (!ready || !focusSubmitWhenReady.current) return;
    focusSubmitWhenReady.current = false;
    submitRef.current?.focus({ preventScroll: true });
  }, [ready]);

  useEffect(() => {
    if (claimsKeys) rootRef.current?.focus({ preventScroll: true });
    return () => {
      if (advanceTimer.current !== null) clearTimeout(advanceTimer.current);
    };
  }, []);

  return {
    rootRef,
    submitRef,
    questions,
    flow,
    step,
    question,
    draft: draftAt(flow, step),
    isLast,
    ready,
    busy,
    error,
    flash,
    waitingForFocus: !scoped && !claimsKeys,
    claimKeys: () => setClaimsKeys(!scoped),
    focusRoot: () => rootRef.current?.focus({ preventScroll: true }),
    moveTo,
    pick,
    advance,
    submit,
    skip,
    typeCustom,
  };
}
