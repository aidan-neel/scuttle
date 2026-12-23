import type { AgentIssue, AgentIssueState } from "@scuttle/contracts";
import { createContext, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIssueCardMenuActions } from "./IssueCardMenuProvider.tsx";
import { ISSUE_STATE_ORDER } from "./issueMeta.ts";

export const IssueDropTarget = createContext<AgentIssueState | null>(null);

interface Gesture {
  readonly issue: AgentIssue;
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  dragging: boolean;
}

function columnAt(event: PointerEvent<HTMLDivElement>) {
  const column = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest("[data-issue-column]");
  if (!column || !event.currentTarget.contains(column)) return null;
  return (
    ISSUE_STATE_ORDER.find((state) => state === column.getAttribute("data-issue-column")) ?? null
  );
}

export function IssueBoard({
  issues,
  children,
}: {
  readonly issues: ReadonlyArray<AgentIssue>;
  readonly children: ReactNode;
}) {
  const { patch } = useIssueCardMenuActions();
  const gesture = useRef<Gesture | null>(null);
  const [target, setTarget] = useState<AgentIssueState | null>(null);
  const [preview, setPreview] = useState<{ issue: AgentIssue; x: number; y: number } | null>(null);

  const reset = () => {
    gesture.current = null;
    setPreview(null);
    setTarget(null);
  };

  return (
    <div
      data-issue-board=""
      className="flex min-h-0 flex-1 overflow-x-auto px-2 py-2.5"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
        const card = event.target.closest<HTMLElement>("[data-issue-card]");
        if (!card) return;
        const issue = issues.find((item) => item.id === card.dataset.issueCard);
        if (!issue) return;
        card.setPointerCapture(event.pointerId);
        gesture.current = {
          issue,
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          dragging: false,
        };
      }}
      onPointerMove={(event) => {
        const current = gesture.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const { clientX: x, clientY: y } = event;
        if (!current.dragging) {
          if (Math.hypot(x - current.x, y - current.y) < 5) return;
          // Transfer capture so the click after a drag cannot open the source card.
          event.currentTarget.setPointerCapture(event.pointerId);
          current.dragging = true;
        }
        setPreview({ issue: current.issue, x, y });
        setTarget(columnAt(event));
      }}
      onPointerUp={(event) => {
        const current = gesture.current;
        if (!current || current.pointerId !== event.pointerId) return;
        reset();
        if (!current.dragging) return;
        const state = columnAt(event);
        if (state && state !== current.issue.state) patch(current.issue, { state });
      }}
      onLostPointerCapture={(event) => {
        if (event.target === event.currentTarget && gesture.current?.pointerId === event.pointerId)
          reset();
      }}
      onPointerCancel={(event) => {
        if (gesture.current?.pointerId === event.pointerId) reset();
      }}
    >
      <IssueDropTarget value={target}>{children}</IssueDropTarget>
      {preview &&
        createPortal(
          <div
            aria-hidden
            className="pointer-events-none fixed z-50 max-w-64 truncate rounded-card bg-panel p-3 text-body text-fg shadow-raised"
            style={{ left: preview.x + 12, top: preview.y + 12 }}
          >
            {preview.issue.key} · {preview.issue.title}
          </div>,
          document.body,
        )}
    </div>
  );
}
