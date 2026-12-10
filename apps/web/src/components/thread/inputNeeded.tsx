import type { ThreadTurn } from "@scuttle/contracts";
import type { ApprovalId } from "@scuttle/shared/ids";
import { useReducer } from "react";
import { findPendingInput } from "./pendingInput.ts";

const addOnce = (ids: ReadonlyArray<ApprovalId>, id: ApprovalId) =>
  ids.includes(id) ? ids : [...ids, id];

/**
 * Tracks the requests waiting on the user and which one to announce. A request is announced once:
 * when a covering panel hides it, or when the scroll pill reports it out of view.
 */
export function useInputNeeded(turns: ReadonlyArray<ThreadTurn>, covered: boolean) {
  const [announced, announce] = useReducer(addOnce, []);
  const { permissionId, questionId } = findPendingInput(turns);
  const pendingIds = [permissionId, questionId].filter((id) => id !== null);
  const unannounced = covered ? pendingIds.find((id) => !announced.includes(id)) : undefined;
  if (unannounced !== undefined) announce(unannounced);
  const last = announced.at(-1);

  return {
    announce,
    permissionId,
    pending: pendingIds.length > 0,
    announcing: last !== undefined && pendingIds.includes(last) ? last : null,
  };
}

export function InputNeededStatus({ announcing }: { readonly announcing: ApprovalId | null }) {
  return (
    <span role="status" className="sr-only">
      {announcing !== null && <span key={announcing}>Input needed</span>}
    </span>
  );
}
