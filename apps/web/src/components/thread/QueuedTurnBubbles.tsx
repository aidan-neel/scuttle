import {
  Paperclip as PaperclipIcon,
  TrashTwo as TrashTwoIcon,
  EditOne as EditOneIcon,
  Navigation as NavigationIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { QueuedTurn, ThreadDetail } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { type RefObject, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { userBubbleClass } from "./userBubble.ts";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";
import { activeQueuedTurns } from "@/lib/threadDetailReducer.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import type { ComposerHandle, ComposerSubmitPayload } from "@/components/home/Composer.tsx";
import type { ComposerSubmitOutcome } from "@/components/home/ComposerBottomBar.tsx";

interface QueuedTurnBubblesProps {
  readonly items: ReadonlyArray<QueuedTurn>;
  readonly running: boolean;
  readonly editingId: string | null;
  readonly busyId: string | null;
  readonly onSteerNow: (item: QueuedTurn) => void;
  readonly onEdit: (item: QueuedTurn) => void;
  readonly onCancelEdit: () => void;
  readonly onRemove: (item: QueuedTurn) => void;
}

function QueuedTurnBubble({
  lead,
  item,
  index,
  running,
  editing,
  busy,
  onSteerNow,
  onEdit,
  onCancelEdit,
  onRemove,
}: {
  readonly lead: boolean;
  readonly item: QueuedTurn;
  readonly index: number;
  readonly running: boolean;
  readonly editing: boolean;
  readonly busy: boolean;
  readonly onSteerNow: () => void;
  readonly onEdit: () => void;
  readonly onCancelEdit: () => void;
  readonly onRemove: () => void;
}) {
  const attachmentCount = item.attachments?.length ?? 0;
  const sendLabel = running ? "Steer now" : "Send next";

  return (
    <div
      data-editing={editing ? "" : undefined}
      aria-busy={busy}
      className={cn(
        "group ml-auto flex w-fit max-w-[78%] flex-col items-end gap-0.5 pt-3",
        busy && "opacity-60",
      )}
    >
      <div className="flex max-w-full items-start gap-2">
        <DotSpinner
          variant="working"
          label="Queued"
          className={cn("size-3 text-fg-muted", lead ? "mt-2.5" : "mt-[0.8125rem]")}
        />
        <div data-queued-bubble="" className={userBubbleClass(lead, true)}>
          {item.prompt && <p className="line-clamp-5">{item.prompt}</p>}
          {attachmentCount > 0 && (
            <span className="flex items-center gap-1 text-meta leading-5">
              <Icon icon={PaperclipIcon} className="size-[0.8125rem]" />
              {attachmentCount} {attachmentCount === 1 ? "attachment" : "attachments"}
            </span>
          )}
        </div>
      </div>
      {editing ? (
        <div className="flex items-center gap-1 text-meta text-fg-muted">
          Editing in composer
          <Button type="button" variant="ghost" size="sm" onClick={onCancelEdit}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-(--dur-hover) group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={sendLabel}
            disabled={busy}
            onClick={onSteerNow}
            title={running ? "Send into the active turn now" : "Send now, ahead of the queue"}
            className="active:scale-[0.97]"
          >
            <Icon icon={NavigationIcon} />
          </Button>
          {item.origin !== "agent" && !item.id.startsWith("resume:") && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit queued message ${index + 1}`}
              title="Edit in composer"
              disabled={busy}
              onClick={onEdit}
              className="active:scale-[0.94]"
            >
              <Icon icon={EditOneIcon} />
            </Button>
          )}{" "}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove queued message ${index + 1}`}
            title="Remove from queue"
            disabled={busy}
            onClick={onRemove}
            className="hover:text-danger active:scale-[0.94]"
          >
            <Icon icon={TrashTwoIcon} />
          </Button>
        </div>
      )}
    </div>
  );
}

export function QueuedTurnBubbles({
  lead = false,
  items,
  running,
  editingId,
  busyId,
  onSteerNow,
  onEdit,
  onCancelEdit,
  onRemove,
}: QueuedTurnBubblesProps & { readonly lead?: boolean }) {
  const fadeOnly = useSoftwareRenderer();

  return (
    <ol aria-label="Queued messages" className="empty:hidden">
      <AnimatePresence initial={false}>
        {items.map((item, index) => (
          <HeightReveal key={item.id} as="li" fadeOnly={fadeOnly}>
            <QueuedTurnBubble
              item={item}
              lead={lead}
              index={index}
              running={running}
              editing={item.id === editingId}
              busy={item.id === busyId}
              onSteerNow={() => onSteerNow(item)}
              onEdit={() => onEdit(item)}
              onCancelEdit={onCancelEdit}
              onRemove={() => onRemove(item)}
            />
          </HeightReveal>
        ))}
      </AnimatePresence>
    </ol>
  );
}

export function useQueuedTurns({
  detail,
  running,
  composerRef,
  onError,
}: {
  readonly detail: ThreadDetail;
  readonly running: boolean;
  readonly composerRef: RefObject<ComposerHandle | null>;
  readonly onError: (message: string | null) => void;
}) {
  const { editQueuedTurn, cancelQueuedTurn, promoteQueuedTurn } = useWorkspaceActions();
  const threadId = detail.thread.id;
  const [editing, setEditing] = useState<{ readonly threadId: string; readonly id: string } | null>(
    null,
  );
  const [busy, setBusy] = useState<{
    readonly threadId: string;
    readonly id: string | null;
  } | null>(null);
  const [scopeThreadId, setScopeThreadId] = useState(threadId);
  if (scopeThreadId !== threadId) {
    setScopeThreadId(threadId);
    setEditing(null);
    setBusy(null);
  }
  const items = activeQueuedTurns(detail.queuedTurns ?? []);
  const editingId = editing?.threadId === threadId ? editing.id : null;
  const busyId = busy?.threadId === threadId ? busy.id : null;
  const editingItem = items.find((item) => item.id === editingId) ?? null;

  const act = async (item: QueuedTurn, run: () => Promise<unknown>, fallback: string) => {
    setBusy({ threadId, id: item.id });
    onError(null);
    await run().catch((error: unknown) => onError(describeApiError(error, fallback)));
    setBusy({ threadId, id: null });
  };

  const submitEdit = async (
    payload: ComposerSubmitPayload,
  ): Promise<ComposerSubmitOutcome | null> => {
    if (editingItem === null) return null;
    const updated = await editQueuedTurn(threadId, editingItem.id, {
      prompt: payload.prompt,
      ...(payload.attachments.length > 0
        ? { attachments: [...(editingItem.attachments ?? []), ...payload.attachments] }
        : {}),
    });
    setEditing(null);
    return updated.status === "queued" ? { kind: "edited" } : null;
  };

  const bubbles: QueuedTurnBubblesProps = {
    items,
    running,
    editingId,
    busyId,
    onSteerNow: (item) =>
      void act(item, () => promoteQueuedTurn(threadId, item.id), "Could not send that message."),
    onEdit: (item) => {
      setEditing({ threadId, id: item.id });
      composerRef.current?.setDraft(item.prompt);
    },
    onCancelEdit: () => {
      setEditing(null);
      composerRef.current?.setDraft("");
    },
    onRemove: (item) =>
      void act(item, () => cancelQueuedTurn(threadId, item.id), "Could not remove that message."),
  };

  return { bubbles, submitEdit };
}
