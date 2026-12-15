import { describeApiError } from "@scuttle/client-runtime";
import type { SkillEditorSession } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { ThreadView } from "@/components/thread/ThreadView.tsx";
import { ConversationPageSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { useThreadDetail, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export interface SkillEditorHandle {
  readonly sendPrompt: (prompt: string) => Promise<void>;
}

interface SkillEditorPaneProps {
  readonly personalDir: string | null;
  readonly ensureEditorSession: () => Promise<SkillEditorSession>;
  readonly onSkillsChanged: () => void;
  readonly pendingPrompt: string | null;
  readonly onPendingPromptConsumed: () => void;
}

export function SkillEditorPane({
  personalDir,
  ensureEditorSession,
  onSkillsChanged,
  pendingPrompt,
  onPendingPromptConsumed,
}: SkillEditorPaneProps) {
  const navigate = useNavigate();
  const [session, setSession] = useState<SkillEditorSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { loadThreadDetail, setActiveThread, sendTurn } = useWorkspaceActions();
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);

  useEffect(() => {
    let live = true;
    setError(null);
    void ensureEditorSession().then(
      (next) => {
        if (live) setSession(next);
      },
      (cause: unknown) => {
        if (live) setError(describeApiError(cause, "Could not open the Skill Editor agent."));
      },
    );
    return () => {
      live = false;
    };
  }, [ensureEditorSession]);

  const threadId = session?.threadId ?? null;
  const detail = useThreadDetail(threadId ?? "");

  useEffect(() => {
    if (threadId === null) return;
    setActiveThread(threadId);
    return () => {
      setActiveThread(null);
    };
  }, [threadId, setActiveThread]);

  useEffect(() => {
    if (threadId === null) return;
    void loadThreadDetail(threadId).catch((cause: unknown) => {
      setError(describeApiError(cause, "Could not load the Skill Editor thread."));
    });
  }, [threadId, syncEpoch, loadThreadDetail]);

  const turnCount = detail?.turns.length ?? 0;
  const lastTurnStatus = detail?.turns.at(-1)?.status;
  const prevSettledKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (turnCount === 0 || lastTurnStatus === undefined || lastTurnStatus === "running") return;
    const key = `${turnCount}:${lastTurnStatus}`;
    if (prevSettledKeyRef.current !== null && prevSettledKeyRef.current !== key) {
      onSkillsChanged();
    }
    prevSettledKeyRef.current = key;
  }, [turnCount, lastTurnStatus, onSkillsChanged]);

  useEffect(() => {
    if (pendingPrompt === null || detail === undefined) return;
    onPendingPromptConsumed();
    void sendTurn(detail.thread.id, {
      prompt: pendingPrompt,
      modelSelection: detail.thread.modelSelection,
    });
  }, [pendingPrompt, detail, onPendingPromptConsumed, sendTurn]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-line">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className="size-2 shrink-0 rounded-full bg-success" />
          <span className="truncate text-label font-medium text-fg">Skill Editor</span>
        </div>
        {personalDir !== null && (
          <code className="max-w-[16rem] truncate font-mono text-meta text-fg-faint">
            {personalDir}
          </code>
        )}
      </div>

      {error !== null ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center text-label text-danger">
          {error}
        </div>
      ) : detail !== undefined ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <ThreadView
            detail={detail}
            crewDelegation={undefined}
            jumpTurnId={undefined}
            onJumpHandled={() => {}}
            onOpenThread={(childThreadId) =>
              void navigate({ to: "/threads/$threadId", params: { threadId: childThreadId } })
            }
          />
        </div>
      ) : (
        <Skeleton loading label="Loading skill editor" className="skullet-fill">
          <ConversationPageSkeleton showBreadcrumb={false} />
        </Skeleton>
      )}
    </div>
  );
}
