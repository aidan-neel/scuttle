import { Popover } from "@base-ui/react/popover";
import {
  CheckCircle as CheckCircleIcon,
  Send as SendIcon,
  TrashTwo as TrashTwoIcon,
} from "@mynaui/icons-react";
import type { DesignArtboard, DesignComment } from "@scuttle/contracts";
import type { DesignArtboardId, DesignCommentId } from "@scuttle/shared/ids";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import {
  type CommentMark,
  openCommentsOn,
  parseCommentMarkRect,
  type Rect,
  stripCommentMark,
  type Viewport,
} from "./designCanvasModel.ts";

export interface CommentDraft {
  readonly artboardId: DesignArtboardId;
  readonly nodeId: string | null;
  readonly x: number;
  readonly y: number;
  readonly mark: CommentMark;
  readonly tone: "comment" | "sticky";
}

interface DesignCommentOverlayProps {
  readonly viewport: Viewport;
  readonly artboards: ReadonlyArray<DesignArtboard>;
  readonly comments: ReadonlyArray<DesignComment>;
  readonly activeCommentId: DesignCommentId | null;
  readonly onActiveCommentChange: (commentId: DesignCommentId | null) => void;
  readonly draft: CommentDraft | null;
  readonly onCancelDraft: () => void;
  readonly onSaveDraft: (draft: CommentDraft, text: string, send: boolean) => Promise<void>;
  readonly onResolve: (comment: DesignComment) => Promise<void>;
  readonly onDelete: (comment: DesignComment) => Promise<void>;
  readonly onSend: (comment: DesignComment) => Promise<void>;
}

const POPUP =
  "w-72 origin-(--transform-origin) rounded-card bg-menu p-2.5 shadow-menu outline-none transition-[opacity,scale] duration-120 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:scale-95 data-starting-style:opacity-0";

const PIN =
  "absolute z-10 grid size-6 -translate-y-full cursor-pointer place-items-center rounded-full rounded-bl-none text-[0.6875rem] font-semibold tabular-nums shadow-[0_0_0_1.5px_white,0_4px_10px_-2px_rgb(0_0_0/40%)] outline-none transition-transform duration-(--dur-hover) hover:scale-110 focus-visible:shadow-[0_0_0_1.5px_white,var(--shadow-focus)]";

const TIME = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const toScreen = (viewport: Viewport, artboard: DesignArtboard, x: number, y: number) => ({
  left: viewport.x + (artboard.x + x) * viewport.zoom,
  top: viewport.y + (artboard.y + y) * viewport.zoom,
});

const rectToScreen = (viewport: Viewport, artboard: DesignArtboard, rect: Rect) => ({
  ...toScreen(viewport, artboard, rect.x, rect.y),
  width: rect.width * viewport.zoom,
  height: rect.height * viewport.zoom,
});

export function DesignCommentOverlay({
  viewport,
  artboards,
  comments,
  activeCommentId,
  onActiveCommentChange,
  draft,
  onCancelDraft,
  onSaveDraft,
  onResolve,
  onDelete,
  onSend,
}: DesignCommentOverlayProps) {
  const draftArtboard =
    draft === null ? undefined : artboards.find((a) => a.id === draft.artboardId);
  const activeComment = comments.find((c) => c.id === activeCommentId) ?? null;
  const activeArtboard = artboards.find((a) => a.id === activeComment?.artboardId);
  const activeMark = activeComment === null ? null : parseCommentMarkRect(activeComment.body);

  return (
    <>
      {activeArtboard !== undefined && activeMark !== null && (
        <span
          aria-hidden
          className="pointer-events-none absolute rounded-[3px] border-[1.5px] border-dashed border-primary bg-primary/8"
          style={rectToScreen(viewport, activeArtboard, activeMark)}
        />
      )}
      {draft !== null && draftArtboard !== undefined && draft.mark.kind !== "pin" && (
        <DraftMark viewport={viewport} artboard={draftArtboard} mark={draft.mark} />
      )}
      {artboards.map((artboard) =>
        openCommentsOn(comments, artboard.id).map((comment, index) => (
          <Popover.Root
            key={comment.id}
            open={comment.id === activeCommentId}
            onOpenChange={(open) => onActiveCommentChange(open ? comment.id : null)}
          >
            <Popover.Trigger
              data-canvas-control
              aria-label={`Comment ${index + 1}: ${stripCommentMark(comment.body)}`}
              className={cn(PIN, "bg-primary text-on-primary")}
              style={toScreen(viewport, artboard, comment.x, comment.y)}
            >
              {index + 1}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner side="right" align="start" sideOffset={8} className="z-50">
                <Popover.Popup aria-label="Comment" className={POPUP}>
                  <CommentViewer
                    comment={comment}
                    artboardName={artboard.name}
                    onResolve={onResolve}
                    onDelete={onDelete}
                    onSend={onSend}
                  />
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        )),
      )}
      {draft !== null && draftArtboard !== undefined && (
        <Popover.Root open onOpenChange={(open) => !open && onCancelDraft()}>
          <Popover.Trigger
            data-canvas-control
            aria-label="New comment"
            className={cn(
              PIN,
              draft.tone === "sticky"
                ? "bg-[#f5c84c] text-[#3b2f05]"
                : "bg-primary text-on-primary",
            )}
            style={toScreen(viewport, draftArtboard, draft.x, draft.y)}
          >
            +
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner side="right" align="start" sideOffset={8} className="z-50">
              <Popover.Popup
                aria-label={draft.tone === "sticky" ? "New sticky note" : "New comment"}
                className={POPUP}
              >
                <CommentComposer draft={draft} onCancel={onCancelDraft} onSave={onSaveDraft} />
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
    </>
  );
}

export function DraftMark({
  viewport,
  artboard,
  mark,
}: {
  readonly viewport: Viewport;
  readonly artboard: DesignArtboard;
  readonly mark: Exclude<CommentMark, { readonly kind: "pin" }>;
}) {
  if (mark.kind === "box") {
    return (
      <span
        aria-hidden
        className="pointer-events-none absolute rounded-[3px] border-[1.5px] border-primary bg-primary/10"
        style={rectToScreen(viewport, artboard, mark.rect)}
      />
    );
  }
  const origin = toScreen(viewport, artboard, 0, 0);
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute overflow-visible"
      style={{ ...origin, width: 1, height: 1 }}
    >
      <path
        d={mark.path}
        transform={`scale(${viewport.zoom})`}
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth={2.5 / viewport.zoom}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CommentComposer({
  draft,
  onCancel,
  onSave,
}: {
  readonly draft: CommentDraft;
  readonly onCancel: () => void;
  readonly onSave: (draft: CommentDraft, text: string, send: boolean) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState<"save" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const empty = text.trim().length === 0;

  const save = async (send: boolean) => {
    if (empty || pending !== null) return;
    setPending(send ? "send" : "save");
    setError(null);
    try {
      await onSave(draft, text, send);
    } catch {
      setError("Couldn't save the comment. Check the server, then try again.");
      setPending(null);
    }
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save(false);
      }}
    >
      <textarea
        autoFocus
        rows={3}
        value={text}
        maxLength={2000}
        aria-label={draft.tone === "sticky" ? "Sticky note" : "Comment"}
        placeholder={
          draft.mark.kind === "pin"
            ? draft.tone === "sticky"
              ? "Write a note for the agent…"
              : "What should change here?"
            : "What should change in the marked area?"
        }
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void save(event.shiftKey);
          }
        }}
        className="w-full resize-none rounded-control bg-canvas px-2.5 py-2 text-label text-fg shadow-[inset_0_0_0_1px_var(--color-edge)] outline-none placeholder:text-fg-faint focus:shadow-[inset_0_0_0_1px_var(--color-edge-strong),var(--shadow-focus)]"
      />
      {error !== null && (
        <p role="alert" className="text-meta text-danger">
          {error}
        </p>
      )}
      <div className="flex items-center gap-1.5">
        <Button type="button" variant="ghost" size="md" onClick={onCancel}>
          Cancel
        </Button>
        <span className="flex-1" />
        <Button type="submit" variant="secondary" size="md" disabled={empty || pending !== null}>
          {pending === "save" ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="md"
          disabled={empty || pending !== null}
          onClick={() => void save(true)}
        >
          <Icon icon={SendIcon} />
          {pending === "send" ? "Sending…" : "Save & send"}
        </Button>
      </div>
    </form>
  );
}

function CommentViewer({
  comment,
  artboardName,
  onResolve,
  onDelete,
  onSend,
}: {
  readonly comment: DesignComment;
  readonly artboardName: string;
  readonly onResolve: (comment: DesignComment) => Promise<void>;
  readonly onDelete: (comment: DesignComment) => Promise<void>;
  readonly onSend: (comment: DesignComment) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: (comment: DesignComment) => Promise<void>, failure: string) => {
    setPending(true);
    setError(null);
    try {
      await action(comment);
    } catch {
      setError(failure);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-meta text-fg-muted">
        {artboardName} · {TIME.format(new Date(comment.createdAt))}
      </p>
      <p className="text-label leading-5 break-words whitespace-pre-wrap text-fg">
        {stripCommentMark(comment.body)}
      </p>
      {error !== null && (
        <p role="alert" className="text-meta text-danger">
          {error}
        </p>
      )}
      <div className="flex items-center gap-1 border-t border-line pt-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Delete comment"
          disabled={pending}
          onClick={() => void run(onDelete, "Couldn't delete the comment. Try again.")}
        >
          <Icon icon={TrashTwoIcon} />
        </Button>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="md"
          disabled={pending}
          onClick={() => void run(onSend, "Couldn't send to the thread. Try again.")}
        >
          <Icon icon={SendIcon} />
          Send to thread
        </Button>
        <Button
          variant="secondary"
          size="md"
          disabled={pending}
          onClick={() => void run(onResolve, "Couldn't resolve the comment. Try again.")}
        >
          <Icon icon={CheckCircleIcon} />
          Resolve
        </Button>
      </div>
    </div>
  );
}
