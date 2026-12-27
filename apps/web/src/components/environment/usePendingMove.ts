import { describeApiError } from "@scuttle/client-runtime";
import type { QueueEnvironmentMoveInput, Thread } from "@scuttle/contracts";
import { useState } from "react";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { getEnvironmentApi, isMovingAfterTurn } from "./environmentClient.ts";

export type PendingMoveStage = "queued" | "moving" | "failed";

const stageOf = (thread: Thread): PendingMoveStage | null => {
  const pending = thread.pendingEnvironmentMove;
  if (pending === undefined) return null;
  if (pending.failure !== undefined) return "failed";

  return isMovingAfterTurn(thread) ? "queued" : "moving";
};

/** The move a thread waits on, or the one that failed, with ways to drop it or try it again. */
export function usePendingMove(thread: Thread) {
  const workspace = useWorkspaceTarget();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = thread.pendingEnvironmentMove;

  const send = async (input: QueueEnvironmentMoveInput) => {
    setSending(true);
    setError(null);

    try {
      const api = await getEnvironmentApi(workspace);
      await api.moveThread(thread.id, input);
    } catch (cause) {
      setError(describeApiError(cause, "The other machine didn’t answer."));
    } finally {
      setSending(false);
    }
  };

  /** Picking the machine the thread is on drops its waiting move. */
  const cancel = () => send({ targetEnvironmentId: thread.environment?.id ?? null });

  const retry = async () => {
    if (pending === undefined) return;
    const { to, targetCwd, targetProjectId } = pending;
    await send({
      targetEnvironmentId: to?.id ?? null,
      ...(targetCwd !== undefined && { targetCwd }),
      ...(targetProjectId !== undefined && { targetProjectId }),
    });
  };

  return { pending, stage: stageOf(thread), sending, error, cancel, retry };
}
