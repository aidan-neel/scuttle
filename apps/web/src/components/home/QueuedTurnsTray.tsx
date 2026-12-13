import {
  Paperclip as PaperclipIcon,
  TrashTwo as TrashTwoIcon,
  EditOne as EditOneIcon,
  Navigation as NavigationIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { QueuedTurn, ThreadDetail } from "@scuttle/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type RefObject, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { easeOut, heightReveal, spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { activeQueuedTurns } from "@/lib/threadDetailReducer.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import type { ComposerHandle, ComposerSubmitPayload } from "./Composer.tsx";
import { COMPOSER_SHELF, type ComposerSubmitOutcome } from "./ComposerBottomBar.tsx";

interface QueuedTurnsTrayProps {
  readonly items: ReadonlyArray<QueuedTurn>;
  readonly running: boolean;
  readonly editingId: string | null;
  readonly busyId: string | null;
  readonly onSteerNow: (item: QueuedTurn) => void;
  readonly onEdit: (item: QueuedTurn) => void;
  readonly onCancelEdit: () => void;
  readonly onRemove: (item: QueuedTurn) => void;
}

export const queuedSnippet = (prompt: string): string => prompt.replace(/\s+/g, " ").trim();

const FADE = { duration: 0.12, ease: easeOut } as const;
const LEAVE = { duration: 0.14, ease: easeOut } as const;

const FADE_ONLY = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: FADE },
  exit: { opacity: 0, transition: FADE },
} as const;

export const queuedTrayMotion = (still: boolean) =>
  still
    ? FADE_ONLY
    : {
        initial: { height: 0, opacity: 0, y: 8, scale: 0.98 },
        animate: { height: "auto", opacity: 1, y: 0, scale: 1, transition: spring.smooth },
        exit: { height: 0, opacity: 0, y: 6, scale: 0.98, transition: LEAVE },
      };

export const queuedRowMotion = (still: boolean) =>
  still ? FADE_ONLY : { ...heightReveal, exit: { ...heightReveal.exit, transition: LEAVE } };

const EASE = "duration-(--dur-hover) motion-reduce:transition-none";
const REVEAL = `opacity-70 transition-opacity ${EASE} group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100`;

function QueuedTurnRow({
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
  const snippet = queuedSnippet(item.prompt);
  const sendLabel = running ? "Steer now" : "Send next";

  return (
    <div
      data-editing={editing ? "" : undefined}
      className={cn(
        "group flex items-start rounded-chip py-1 pr-1 pl-[0.4375rem] transition-[background-color,opacity]",
        EASE,
        editing ? "bg-input/10" : "hover:bg-(--wash) focus-within:bg-(--wash)",
        busy && "opacity-60",
      )}
    >
      <span
        className={cn(
          "flex h-6 w-[1.125rem] shrink-0 items-center font-mono text-[0.6875rem] tabular-nums",
          editing ? "text-input" : "text-fg-muted",
        )}
      >
        {index + 1}
      </span>
      <div className="mr-2 flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
        {snippet.length > 0 && (
          <p
            className={cn(
              "line-clamp-2 text-label leading-5 break-words",
              editing ? "text-fg" : "text-fg-secondary",
            )}
          >
            {snippet}
          </p>
        )}
        {(attachmentCount > 0 || editing) && (
          <p className="flex items-center gap-2 text-meta text-fg-muted">
            {attachmentCount > 0 && (
              <span className="inline-flex items-center gap-1">
                <Icon icon={PaperclipIcon} className="size-[0.8125rem]" />
                {attachmentCount} {attachmentCount === 1 ? "attachment" : "attachments"}
              </span>
            )}
            {editing && <span className="text-input">Editing in composer</span>}
          </p>
        )}
      </div>
      {editing ? (
        <Button type="button" variant="ghost" size="sm" onClick={onCancelEdit}>
          Cancel
        </Button>
      ) : (
        <div className={cn("flex h-6 shrink-0 items-center gap-0.5", REVEAL)}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={onSteerNow}
            title={running ? "Send into the active turn now" : "Send now, ahead of the queue"}
            className="active:scale-[0.97]"
          >
            <Icon icon={NavigationIcon} />
            <span className="@max-md/tray:sr-only">{sendLabel}</span>
          </Button>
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

export function QueuedTurnsTray({
  items,
  running,
  editingId,
  busyId,
  onSteerNow,
  onEdit,
  onCancelEdit,
  onRemove,
}: QueuedTurnsTrayProps) {
  const still = useReducedMotion() === true || isSoftwareRenderer();

  return (
    <AnimatePresence initial={false}>
      {items.length > 0 && (
        <motion.section
          key="queued-tray"
          aria-label="Queued messages"
          {...queuedTrayMotion(still)}
          className={cn(
            "-mb-px origin-bottom overflow-hidden rounded-t-[0.625rem]",
            COMPOSER_SHELF,
          )}
        >
          <div className="@container/tray px-1 pb-1">
            <header className="flex h-[2.125rem] items-center justify-between gap-2 pr-2 pl-[0.4375rem]">
              <h3 className="flex items-baseline gap-1.5 text-meta font-medium text-fg-secondary">
                Queued
                <span className="font-mono text-[0.6875rem] font-normal text-fg-muted tabular-nums">
                  {items.length}
                </span>
              </h3>
              {running && <p className="truncate text-meta text-fg-muted">Runs after this turn</p>}
            </header>
            <ol className="scrollbar-none flex max-h-44 flex-col overflow-y-auto">
              <AnimatePresence initial={false}>
                {items.map((item, index) => (
                  <motion.li key={item.id} {...queuedRowMotion(still)} className="overflow-hidden">
                    <QueuedTurnRow
                      item={item}
                      index={index}
                      running={running}
                      editing={item.id === editingId}
                      busy={item.id === busyId}
                      onSteerNow={() => onSteerNow(item)}
                      onEdit={() => onEdit(item)}
                      onCancelEdit={onCancelEdit}
                      onRemove={() => onRemove(item)}
                    />
                  </motion.li>
                ))}
              </AnimatePresence>
            </ol>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

export function useQueuedTurnsTray({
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
  // The tray follows the open thread, so a switch drops an edit or a send that belonged to the last.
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

  const tray: QueuedTurnsTrayProps = {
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

  return { tray, submitEdit };
}
