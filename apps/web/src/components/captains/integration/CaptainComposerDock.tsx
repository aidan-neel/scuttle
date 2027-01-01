import type { AnswerThreadAskRequest, QueuedTurn, Thread } from "@scuttle/contracts";
import type { ThreadAskId } from "@scuttle/shared/ids";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { type WaitingMessage, WaitingMessages } from "../steering/index.ts";
import { NeedsYouDock } from "../stream/index.ts";
import { useCaptainSwarms, useWorkMutation } from "../workApi.ts";
import { useCaptainWorkbench } from "./captainWorkbench.tsx";

export interface QueueControls {
  readonly items: ReadonlyArray<QueuedTurn>;
  readonly editingId: string | null;
  readonly busyId: string | null;
  readonly onSteerNow: (item: QueuedTurn) => void;
  readonly onEdit: (item: QueuedTurn) => void;
  readonly onCancelEdit: () => void;
  readonly onRemove: (item: QueuedTurn) => void;
}

const attachmentLabel = (count: number) => (count === 1 ? "1 attachment" : `${count} attachments`);

/** Queued messages above a Captain's composer. Other threads keep them in the stream. */
function QueuedMessages({ queue }: { readonly queue: QueueControls }) {
  const waiting = queue.items
    .filter(({ id }) => id !== queue.editingId)
    .map((item): WaitingMessage => ({
      id: item.id,
      mode: "queue",
      text: item.prompt || attachmentLabel(item.attachments?.length ?? 0),
    }));
  const withItem = (act: (item: QueuedTurn) => void) => (message: WaitingMessage) => {
    const item = queue.items.find(({ id }) => id === message.id);
    if (item !== undefined) act(item);
  };
  const editing = queue.items.some(({ id }) => id === queue.editingId);
  if (waiting.length === 0 && !editing) return null;

  return (
    <div className="rounded-dock bg-panel px-1.5 pt-1.5">
      <WaitingMessages
        waiting={waiting}
        busyId={queue.busyId}
        onSendNow={withItem(queue.onSteerNow)}
        onEdit={withItem(queue.onEdit)}
        onRemove={withItem(queue.onRemove)}
      />
      {editing && (
        <div className="flex h-8.5 items-center justify-between pb-1.5 pl-2.5 text-button text-fg-muted">
          Editing
          <Button variant="ghost" size="sm" onClick={queue.onCancelEdit}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}

const SWARM_DECISIONS = ["approve", "half_workers", "cancel"] as const;

const swarmDecision = (answer: AnswerThreadAskRequest) =>
  SWARM_DECISIONS.find(
    (decision) => answer.action === "answer" && decision === answer.selectedOptionId,
  ) ?? "cancel";

/** Answers a question. A swarm's budget question goes to the swarm, which then starts or stops. */
export function useResolveAsk(thread: Thread) {
  const mutate = useWorkMutation(thread.id);
  const swarms = useCaptainSwarms(thread.captain === undefined ? null : thread.id);

  return (askId: ThreadAskId, answer: AnswerThreadAskRequest) => {
    const swarm =
      swarms.kind === "ready"
        ? swarms.value.find(({ proposalAskId }) => proposalAskId === askId)
        : undefined;
    return mutate<unknown>((api) =>
      swarm === undefined
        ? api.resolveThreadAsk(askId, answer)
        : api.resolveSwarmProposal(swarm.id, swarmDecision(answer)),
    );
  };
}

/** Puts open questions on top of the thread's own composer, which stays mounted throughout. */
export function CaptainComposerDock({
  thread,
  queue,
  children,
}: {
  readonly thread: Thread;
  readonly queue: QueueControls;
  /** Draws the composer. The placeholder is set while it answers a question. */
  readonly children: (placeholder: string | undefined) => ReactNode;
}) {
  const workbench = useCaptainWorkbench();
  const resolve = useResolveAsk(thread);

  return (
    <>
      {thread.captain !== undefined && <QueuedMessages queue={queue} />}
      <NeedsYouDock
        asks={workbench?.pendingAsks ?? []}
        openAskId={workbench?.openAskId ?? null}
        onOpenAskChange={(askId) => workbench?.setOpenAskId(askId)}
        onResolve={resolve}
        composer={(answer) => children(answer?.placeholder)}
        liveComposer
      />
    </>
  );
}
