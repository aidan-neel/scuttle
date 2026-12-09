import type { ReactNode } from "react";
import { InlineShow } from "@/components/agents/InlineMotion.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import {
  elapsedSince,
  formatLiveElapsed,
  type Presence,
  type PresenceTone,
  quietForMs,
} from "@/lib/livePresence.ts";
import { liveStore } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";

const TONE: Record<PresenceTone, string> = {
  default: "text-fg",
  input: "text-attention",
  danger: "text-danger",
};

const readQuiet = (presence: Presence, threadId: string, nowMs: number) =>
  quietForMs(presence, liveStore.lastEventAt(threadId), nowMs);

function Part({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <>
      <span aria-hidden className="text-fg-muted">
        {" · "}
      </span>
      <span className={cn("tabular-nums", className)}>{children}</span>
    </>
  );
}

const lineCount = (lines: number) => (lines === 1 ? "1 line" : `${lines} lines`);

interface PresenceLineProps {
  readonly presence: Presence;
  readonly threadId: string;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly onInspect?: (() => void) | undefined;
  readonly muted?: boolean;
  /** Shows the elapsed time; off where another clock on screen already counts the same wait. */
  readonly clock?: boolean;
  readonly className?: string;
}

export function PresenceLine({
  presence,
  threadId,
  leading,
  trailing,
  onInspect,
  muted = false,
  clock = true,
  className,
}: PresenceLineProps) {
  const ticking = presence.since !== null;
  const now = useLiveNow(ticking);
  const quiet = ticking ? readQuiet(presence, threadId, now) : null;

  return (
    <div data-presence={presence.kind} className={cn("flex min-w-0 items-center gap-2", className)}>
      {leading}
      <p className="min-w-0 flex-1 truncate text-label leading-5 text-fg-muted">
        <span
          className={
            muted && presence.tone === "default" ? "text-fg-secondary" : TONE[presence.tone]
          }
        >
          {presence.phrase}
        </span>
        {presence.since !== null && (
          <InlineShow when={clock}>
            <Part>{formatLiveElapsed(elapsedSince(presence.since, now))}</Part>
          </InlineShow>
        )}
        {presence.lines !== undefined && presence.lines > 0 && (
          <Part>{lineCount(presence.lines)}</Part>
        )}
        {quiet !== null && <Part className="text-warning">quiet {formatLiveElapsed(quiet)}</Part>}
        {presence.detail !== undefined && <Part>{presence.detail}</Part>}
        {presence.truth !== undefined && <Part>{presence.truth}</Part>}
      </p>
      {quiet !== null && onInspect !== undefined && (
        <Button type="button" variant="ghost" size="sm" onClick={onInspect} className="shrink-0">
          Inspect
        </Button>
      )}
      {trailing}
    </div>
  );
}

export function LiveElapsed({
  since,
  className,
}: {
  readonly since: string;
  readonly className?: string;
}) {
  const now = useLiveNow(true);
  return (
    <span data-live-elapsed="" className={cn("tabular-nums", className)}>
      {formatLiveElapsed(elapsedSince(since, now))}
    </span>
  );
}
