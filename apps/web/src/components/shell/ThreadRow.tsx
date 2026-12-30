import {
  Check as CheckIcon,
  CloudOff as CloudOffIcon,
  Minimize as MinimizeIcon,
} from "@mynaui/icons-react";
import type { ThreadStatus } from "@scuttle/contracts";
import { memo } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ProjectMark } from "@/components/ui/ProjectMark.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { isLiveCompacting } from "@/lib/botMood.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import {
  type ThreadRowCue,
  threadRowCue,
  type ThreadTitleTone,
  threadTitleTone,
} from "@/lib/threadRowCue.ts";
import { threadRowSurface } from "./sidebarRow.ts";
import {
  isCloudThread,
  type ThreadRowActions,
  ThreadRowOptions,
  type ThreadSubject,
} from "./ThreadRowMenu.tsx";

const CUE_ICON_SIZE = "size-3.5";
const CLOUD_IDLE: ThreadStatus = { kind: "idle" };

function CueSlot({ cue }: { readonly cue: ThreadRowCue | null }) {
  if (cue === null) return null;

  return (
    <span className="grid size-3.5 shrink-0 place-items-center">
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
          className={`${CUE_ICON_SIZE} text-fg-muted`}
        />
      );
    case "needs-input":
      return (
        <span
          role="img"
          aria-label="Needs input"
          className="size-1.5 rotate-45 rounded-[1px] bg-attention"
        />
      );
    case "error":
      return <span role="img" aria-label="Error" className="size-1.5 rounded-full bg-danger" />;
    case "finished":
      return <span role="img" aria-label="Finished" className="size-1.5 rounded-full bg-input" />;
  }
}

function ThreadAge({ updatedAt }: { readonly updatedAt: string }) {
  const now = useMinuteNow();

  return (
    <span data-thread-age="" className="text-meta text-fg-faint tabular-nums">
      {formatRelativeAge(updatedAt, now)}
    </span>
  );
}

export function HostLabel({
  name,
  offline,
  maxWidthClass,
  className,
}: {
  readonly name: string;
  readonly offline: boolean;
  readonly maxWidthClass: string;
  readonly className?: string;
}) {
  if (!offline) {
    return (
      <Tooltip content={name}>
        <span
          data-host-label="online"
          className={`${maxWidthClass} shrink-0 truncate text-meta text-fg-muted ${className ?? ""}`}
        >
          {name}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={`${name} · Offline`}>
      <span
        data-host-label="offline"
        className={`inline-flex min-w-0 shrink-0 items-center gap-1 text-meta text-fg-faint ${className ?? ""}`}
      >
        <Icon icon={CloudOffIcon} className="size-3.5 shrink-0" />
        <span className={`${maxWidthClass} truncate`}>{name}</span>
      </span>
    </Tooltip>
  );
}

const TITLE_TONE: Record<ThreadTitleTone, string> = {
  unread: "text-fg",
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
  readonly thread: ThreadSubject;
  readonly selected: boolean;
  readonly unread: boolean;
  readonly isScratch?: boolean;
  readonly workerCount: number;
  readonly promotable: boolean;
  readonly hostName?: string | null;
  readonly hostOffline?: boolean;
  readonly showHost?: boolean;
  readonly showMove?: boolean;
  readonly actions: ThreadRowActions;
  readonly onPrefetch?: (threadId: string) => void;
}

export const ThreadRow = memo(function ThreadRow({
  thread,
  selected,
  unread,
  isScratch = false,
  workerCount,
  promotable,
  hostName = null,
  hostOffline = false,
  showHost = true,
  showMove = true,
  actions,
  onPrefetch,
}: ThreadRowProps) {
  const live = useThreadLive(isCloudThread(thread) ? undefined : thread.id);
  const compacting = isLiveCompacting(live);
  const status = isCloudThread(thread) ? CLOUD_IDLE : thread.status;
  const tone = compacting ? "active" : threadTitleTone(status, { unread, selected });
  const cueKind = compacting ? null : threadRowCue(status, unread);
  const cue = <CueSlot cue={cueKind} />;

  return (
    <div
      className={`group/row relative flex h-[1.875rem] items-center rounded-row pr-2.5 pl-2 [--title-fade:linear-gradient(to_left,transparent_3rem,black_4.5rem)] ${threadRowSurface(selected)}`}
    >
      <button
        type="button"
        tabIndex={0}
        data-thread-row={thread.id}
        aria-label={thread.title}
        title={thread.projectName}
        aria-current={selected}
        onClick={() => actions.open(thread.id)}
        onMouseEnter={() => onPrefetch?.(thread.id)}
        onFocus={() => onPrefetch?.(thread.id)}
        className="absolute inset-0 rounded-row outline-none focus-visible:shadow-(--shadow-focus)"
      />
      <span
        className={`pointer-events-none relative flex min-w-0 flex-1 items-center gap-2 ${FADE_TITLE_WHEN_ENGAGED}`}
      >
        <span className="grid size-5 shrink-0 place-items-center">
          <ProjectMark
            project={{ name: thread.projectName, isScratch }}
            className="size-4.5 rounded-[0.3125rem]"
          />
        </span>
        <span className={`min-w-0 flex-1 truncate text-label ${TITLE_TONE[tone]}`}>
          {thread.title}
        </span>
        <span className={`flex shrink-0 items-center gap-1.5 ${HIDE_WHEN_ENGAGED}`}>
          {showHost && hostName !== null && (
            <HostLabel name={hostName} offline={hostOffline} maxWidthClass="max-w-[4.5rem]" />
          )}
          {compacting ? (
            <span
              data-thread-compacting=""
              className="inline-flex items-center gap-1 text-meta font-medium text-fg-secondary"
            >
              <Icon icon={MinimizeIcon} className="size-3.5 shrink-0" />
              <span className="sr-only">Compacting</span>
            </span>
          ) : (
            <>
              {cue}
              {cueKind === null &&
                (unread ? (
                  <span className="grid size-3.5 shrink-0 place-items-center">
                    <span
                      role="img"
                      aria-label="Unread"
                      className="size-1.5 rounded-full bg-input"
                    />
                  </span>
                ) : (
                  <ThreadAge updatedAt={thread.updatedAt} />
                ))}
            </>
          )}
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
        <ThreadRowOptions
          thread={thread}
          actions={actions}
          workerCount={workerCount}
          promotable={promotable}
          showMove={showMove}
        />
      </span>
    </div>
  );
});
