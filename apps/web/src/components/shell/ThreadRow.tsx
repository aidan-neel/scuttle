import {
  Check as CheckIcon,
  CheckCircle as CheckCircleIcon,
  DangerTriangle as DangerTriangleIcon,
} from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import { memo } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import {
  type ThreadRowCue,
  threadRowCue,
  type ThreadTitleTone,
  threadTitleTone,
} from "@/lib/threadRowCue.ts";
import { threadRowSurface } from "./sidebarRow.ts";
import { type ThreadRowActions, ThreadRowMenu } from "./ThreadRowMenu.tsx";
import { ThreadTitleInput, useRenameReturnFocus } from "./ThreadTitleInput.tsx";

const CUE_ICON_SIZE = "size-3.5";

function CueSlot({ cue }: { readonly cue: ThreadRowCue | null }) {
  if (cue === null) return null;

  return (
    <span className="grid size-4 shrink-0 place-items-center">
      <CueIcon cue={cue} />
    </span>
  );
}

function CueIcon({ cue }: { readonly cue: ThreadRowCue }) {
  switch (cue) {
    case "running":
      return (
        <DotSpinner
          variant="working"
          label="Running"
          className={`${CUE_ICON_SIZE} text-fg-secondary`}
        />
      );
    case "needs-input":
      return <span role="img" aria-label="Needs input" className="size-2 rounded-full bg-danger" />;
    case "error":
      return (
        <Icon icon={DangerTriangleIcon} label="Error" className={`${CUE_ICON_SIZE} text-danger`} />
      );
    case "finished":
      return (
        <Icon icon={CheckCircleIcon} label="Finished" className={`${CUE_ICON_SIZE} text-success`} />
      );
  }
}

const TITLE_TONE: Record<ThreadTitleTone, string> = {
  unread: "font-semibold text-fg",
  active: "text-fg",
  quiet: "text-fg-secondary",
};

const HIDE_WHEN_ENGAGED =
  "transition-opacity duration-150 ease-out group-hover/row:opacity-0 group-has-[:focus-visible]/row:opacity-0 group-has-[[data-popup-open]]/row:opacity-0";

const SHOW_WHEN_ENGAGED =
  "pointer-events-none opacity-0 transition-opacity duration-150 ease-out group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-[:focus-visible]/row:pointer-events-auto group-has-[:focus-visible]/row:opacity-100 group-has-[[data-popup-open]]/row:pointer-events-auto group-has-[[data-popup-open]]/row:opacity-100";

// The quick actions overlay the row's right edge, so the title fades out under them instead of reflowing.
const FADE_TITLE_WHEN_ENGAGED =
  "group-hover/row:[mask-image:var(--title-fade)] group-has-[:focus-visible]/row:[mask-image:var(--title-fade)] group-has-[[data-popup-open]]/row:[mask-image:var(--title-fade)]";

interface ThreadRowProps {
  readonly thread: Thread;
  readonly selected: boolean;
  readonly unread: boolean;
  readonly renaming: boolean;
  readonly workerCount: number;
  readonly actions: ThreadRowActions;
  readonly onPrefetch?: (threadId: Thread["id"]) => void;
}

export const ThreadRow = memo(function ThreadRow({
  thread,
  selected,
  unread,
  renaming,
  workerCount,
  actions,
  onPrefetch,
}: ThreadRowProps) {
  const tone = threadTitleTone(thread.status, { unread, selected });
  const cue = <CueSlot cue={threadRowCue(thread.status, unread)} />;
  const returnFocus = useRenameReturnFocus();

  if (renaming) {
    return (
      <div
        className={`relative flex h-9 items-center gap-2 rounded-row px-2 ${threadRowSurface(selected)}`}
      >
        <ThreadTitleInput
          title={thread.title}
          onDone={(title, refocus) => {
            returnFocus.arm(refocus);
            actions.finishRename(thread, title);
          }}
          className="-ml-1.5 h-7 flex-1 text-body"
        />
        {cue}
      </div>
    );
  }

  return (
    <div
      className={`group/row relative flex h-9 items-center rounded-row px-2 [--title-fade:linear-gradient(to_left,transparent_3rem,black_4.5rem)] ${threadRowSurface(selected)}`}
    >
      <button
        ref={returnFocus.target}
        type="button"
        tabIndex={0}
        data-thread-row={thread.id}
        aria-label={thread.title}
        aria-current={selected}
        onClick={() => actions.open(thread.id)}
        onMouseEnter={() => onPrefetch?.(thread.id)}
        onFocus={() => onPrefetch?.(thread.id)}
        className="absolute inset-0 rounded-row outline-none focus-visible:shadow-(--shadow-focus)"
      />
      <span
        className={`pointer-events-none relative flex min-w-0 flex-1 items-center gap-2 ${FADE_TITLE_WHEN_ENGAGED}`}
      >
        <span className={`min-w-0 flex-1 truncate text-body ${TITLE_TONE[tone]}`}>
          {thread.title}
        </span>
        <span className={`flex shrink-0 items-center gap-1.5 ${HIDE_WHEN_ENGAGED}`}>
          {cue}
          {unread && (
            <span role="img" aria-label="Unread" className="size-1.5 rounded-full bg-input" />
          )}
          <span className="text-meta text-fg-muted tabular-nums">
            {formatRelativeAge(thread.updatedAt)}
          </span>
        </span>
      </span>
      <span
        skullet-ignore=""
        className={`absolute inset-y-0 right-1.5 z-10 flex items-center gap-0.5 ${SHOW_WHEN_ENGAGED}`}
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Settle ${thread.title}`}
          onClick={() => actions.settle(thread)}
        >
          <Icon icon={CheckIcon} />
        </Button>
        <ThreadRowMenu thread={thread} actions={actions} workerCount={workerCount} />
      </span>
    </div>
  );
});
