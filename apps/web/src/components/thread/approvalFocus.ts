import { focusEditorElement } from "@/lib/editorReturnFocus.ts";

export const APPROVAL_SCOPE = "[data-approval-scope]";
const PERMISSION_CARD = "[data-permission-card]";
const QUESTION_PANEL = "[data-question-panel]";

interface ResolvedCard {
  readonly card: HTMLElement;
  readonly scope: Element | null;
  readonly returnFocusId: string;
}

// A resolved card unmounts with focus inside it, which drops focus to <body>. Focus moves on only
// from the card or <body>, so it never leaves a field the reader went to while the answer was sent.
export function returnFocusFromApproval({ card, scope, returnFocusId }: ResolvedCard) {
  const active = document.activeElement;
  if (active !== null && active !== document.body && !card.contains(active)) return;

  const cards = scope?.querySelectorAll<HTMLElement>(PERMISSION_CARD) ?? [];
  const next = [...cards].find((other) => other !== card);
  if (next !== undefined) {
    next.focus();
    return;
  }

  const composer = document.getElementById(returnFocusId);
  if (composer === null) return;
  const question = composer.closest("form")?.querySelector<HTMLElement>(QUESTION_PANEL);
  if (question != null) {
    question.focus({ preventScroll: true });
    return;
  }

  focusEditorElement(composer);
}
