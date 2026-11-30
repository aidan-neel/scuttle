import type { ApprovalId } from "@scuttle/shared/ids";
import type { ThreadTurn } from "@scuttle/contracts";
import { type RefObject, useEffect, useState } from "react";
import { isQuestionApproval } from "./questionModel.ts";

const THRESHOLDS = [0, 0.25, 0.5, 0.75, 1];

export const findPendingPermissionId = (turns: ReadonlyArray<ThreadTurn>): ApprovalId | null => {
  for (const turn of turns) {
    if (turn.status !== "running") continue;
    const match = turn.approvals.find(
      (approval) => approval.status === "pending" && !isQuestionApproval(approval),
    );
    if (match !== undefined) return match.id;
  }
  return null;
};

export const isMostlyInView = (
  card: { readonly height: number; readonly visibleHeight: number },
  viewportHeight: number,
): boolean => card.visibleHeight * 2 >= Math.min(card.height, viewportHeight);

const findCard = (root: HTMLElement | null, approvalId: ApprovalId): HTMLElement | null =>
  root?.querySelector<HTMLElement>(`[data-approval-id="${CSS.escape(approvalId)}"]`) ?? null;

export interface PendingPermission {
  readonly outOfView: boolean;
  readonly announcedId: ApprovalId | null;
  readonly reveal: () => void;
}

export function usePendingPermission(
  scrollRef: RefObject<HTMLDivElement | null>,
  turns: ReadonlyArray<ThreadTurn>,
  unpin: () => void,
): PendingPermission {
  const approvalId = findPendingPermissionId(turns);
  const [hiddenId, setHiddenId] = useState<ApprovalId | null>(null);
  const [announcedId, setAnnouncedId] = useState<ApprovalId | null>(null);
  const outOfView = approvalId !== null && hiddenId === approvalId;
  if (outOfView && announcedId !== approvalId) setAnnouncedId(approvalId);

  useEffect(() => {
    if (approvalId === null) return;
    const root = scrollRef.current;
    const card = findCard(root, approvalId);
    if (root === null || card === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (entry === undefined) return;
        const inView = isMostlyInView(
          {
            height: entry.boundingClientRect.height,
            visibleHeight: entry.intersectionRect.height,
          },
          root.clientHeight,
        );
        setHiddenId(inView ? null : approvalId);
      },
      { root, threshold: THRESHOLDS },
    );
    observer.observe(card);
    return () => {
      observer.disconnect();
      setHiddenId(null);
    };
  }, [approvalId, scrollRef]);

  const reveal = () => {
    const card = approvalId === null ? null : findCard(scrollRef.current, approvalId);
    if (card === null) return;
    unpin();
    card.scrollIntoView({ block: "center" });
    card.focus({ preventScroll: true });
  };

  return { outOfView, announcedId: approvalId === announcedId ? announcedId : null, reveal };
}
