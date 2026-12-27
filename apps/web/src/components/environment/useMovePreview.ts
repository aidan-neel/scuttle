import type { WorkspaceTarget } from "@scuttle/client-runtime";
import type { EnvironmentMovePreview } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getEnvironmentApi } from "./environmentClient.ts";
import type { LiveMoveSubject } from "./moveSubject.ts";

export type MovePreview =
  | { readonly kind: "loading" }
  /** The machine is too old or too slow to say. The move itself still checks everything. */
  | { readonly kind: "unknown" }
  | EnvironmentMovePreview;

const LOADING: MovePreview = { kind: "loading" };
const UNKNOWN: MovePreview = { kind: "unknown" };

/** What the move leaves behind, read again each time the dialog opens or a move fails. */
export function useMovePreview(
  source: WorkspaceTarget,
  subject: LiveMoveSubject | null,
  open: boolean,
  attempt: number,
): MovePreview {
  const [result, setResult] = useState<{ key: string; preview: MovePreview } | null>(null);
  const sourceId = source.kind === "remote" ? source.environmentId : null;
  const threadId = subject?.thread.id ?? null;
  const status = subject?.thread.status.kind;
  const key = open && threadId !== null ? `${sourceId}:${threadId}:${status}:${attempt}` : null;

  useEffect(() => {
    if (key === null || threadId === null) return;
    const controller = new AbortController();
    const show = (preview: MovePreview) => {
      if (!controller.signal.aborted) setResult({ key, preview });
    };
    void getEnvironmentApi(source)
      .then((api) => api.previewMove(threadId, controller.signal))
      .then(show, () => show(UNKNOWN));

    return () => controller.abort();
  }, [key]);

  if (key === null) return UNKNOWN;
  if (result?.key === key) return result.preview;
  // A turn that starts or ends while the dialog is open keeps the last answer until the next one.
  return result?.key.startsWith(`${sourceId}:${threadId}:`) ? result.preview : LOADING;
}
