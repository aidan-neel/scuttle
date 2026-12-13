import { describeApiError } from "@scuttle/client-runtime";
import { useState } from "react";

import type { ComposerSubmitPayload } from "@/components/home/Composer.tsx";
import type { ComposerSubmitOutcome } from "@/components/home/ComposerBottomBar.tsx";
import { isClearCommandPrompt } from "@/components/home/ComposerSlashMenu.tsx";
import { useWorkspaceActions } from "@/lib/workspace.tsx";

export function useClearThread({
  threadId,
  isRunning,
  compacting,
  onError,
}: {
  readonly threadId: string;
  readonly isRunning: boolean;
  readonly compacting: boolean;
  readonly onError: (message: string | null) => void;
}) {
  const { clearThread } = useWorkspaceActions();
  const [clearing, setClearing] = useState<{ readonly threadId: string; readonly active: boolean }>(
    {
      threadId,
      active: false,
    },
  );
  const [scopeThreadId, setScopeThreadId] = useState(threadId);
  if (scopeThreadId !== threadId) {
    setScopeThreadId(threadId);
    setClearing({ threadId, active: false });
  }
  const clearingNow = clearing.threadId === threadId && clearing.active;

  const runClear = async (): Promise<ComposerSubmitOutcome> => {
    if (isRunning) {
      onError("Stop the running turn before clearing this thread's context.");
      return { kind: "failed" };
    }

    if (compacting) {
      onError("Wait for compaction to finish before clearing this thread's context.");
      return { kind: "failed" };
    }

    if (clearingNow) return { kind: "started" };

    onError(null);
    setClearing({ threadId, active: true });

    try {
      await clearThread(threadId);
    } catch (error) {
      onError(describeApiError(error, "Failed to clear context."));
      return { kind: "failed" };
    } finally {
      setClearing({ threadId, active: false });
    }

    return { kind: "started" };
  };

  const onClear = compacting || clearingNow ? undefined : () => void runClear();

  const submitClear = (payload: ComposerSubmitPayload): Promise<ComposerSubmitOutcome> | null =>
    isClearCommandPrompt(payload.prompt, payload.attachments.length) ? runClear() : null;

  return { onClear, submitClear };
}
