import type { RespondApprovalInput } from "@scuttle/contracts";
import { useRef } from "react";
import { focusEditorElement, focusLeft } from "@/lib/editorReturnFocus.ts";

const APPROVAL_SCOPE = "[data-approval-scope]";
const PERMISSION_CARD = "[data-permission-card]";
const QUESTION_PANEL = "[data-question-panel]";

interface ResolvedCard {
  readonly card: HTMLElement;
  readonly scope: Element | null;
  readonly returnFocusId: string;
}

// The turn list and the crew dock are separate scopes that return focus to the same composer, so
// a card's own scope is searched first, then every other scope named after that composer. A card
// animating out is inert and no longer counts.
const pendingCards = (own: Element | null, returnFocusId: string) => {
  const shared = [...document.querySelectorAll(APPROVAL_SCOPE)].filter(
    (scope) => scope !== own && scope.getAttribute("data-approval-scope") === returnFocusId,
  );

  return [own, ...shared]
    .flatMap((scope) => [...(scope?.querySelectorAll<HTMLElement>(PERMISSION_CARD) ?? [])])
    .filter((card) => card.closest("[inert]") === null);
};

// A resolved card unmounts with focus inside it, which drops focus to <body>. Focus moves on only
// from the card or <body>, so it never leaves a field the reader went to while the answer was sent.
function returnFocusFromApproval({ card, scope, returnFocusId }: ResolvedCard) {
  if (focusLeft(card)) return;

  const next = pendingCards(scope, returnFocusId).find(
    (other) => other !== card && other.isConnected,
  );
  if (next !== undefined) {
    next.focus();
    return;
  }

  returnFocusToComposer(returnFocusId);
}

// A waiting question takes the composer's place, so it takes focus first.
export function returnFocusToComposer(returnFocusId: string) {
  const composer = document.getElementById(returnFocusId);
  if (composer === null) return;
  const question = composer.closest("form")?.querySelector<HTMLElement>(QUESTION_PANEL);
  if (question != null) {
    question.focus({ preventScroll: true });
    return;
  }

  focusEditorElement(composer);
}

// The card and its scope are read before the answer is sent, while the card is still mounted.
export function useApprovalFocusReturn(
  returnFocusId: string,
  onRespond: (input: RespondApprovalInput) => Promise<void>,
) {
  const cardRef = useRef<HTMLDivElement | null>(null);

  const respond = async (input: RespondApprovalInput) => {
    const card = cardRef.current;
    const scope = card?.closest(APPROVAL_SCOPE) ?? null;
    await onRespond(input);
    if (card !== null) returnFocusFromApproval({ card, scope, returnFocusId });
  };

  return { cardRef, respond };
}
