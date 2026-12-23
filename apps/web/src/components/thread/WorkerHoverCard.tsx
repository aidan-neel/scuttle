import type { ReactElement } from "react";
import { STATUS_TONE } from "@/components/agents/crewStatus.ts";
import { WorkerFace } from "@/components/agents/WorkerFace.tsx";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { formatLiveElapsed } from "@/lib/livePresence.ts";
import { cn } from "@/lib/utils";
import { HoverCard } from "./HoverCard.tsx";
import { useWorkerSummary, type WorkerDetails } from "./workerSummary.ts";

const MAX_HELPERS = 3;

function WorkerElapsed({ since, until }: NonNullable<WorkerDetails["clock"]>) {
  const now = useLiveNow(until === undefined);
  const end = until === undefined ? now : Date.parse(until);

  return (
    <span data-worker-elapsed="" className="ml-auto shrink-0 tabular-nums">
      {formatLiveElapsed(end - Date.parse(since))}
    </span>
  );
}

function Helpers({ helpers }: Pick<WorkerDetails, "helpers">) {
  return (
    <div className="mt-1 flex flex-col gap-1 text-label text-fg-muted">
      <span>{helpers.length === 1 ? "1 helper" : `${helpers.length} helpers`}</span>
      {helpers.slice(0, MAX_HELPERS).map((helper) => (
        <div key={helper.id} className="flex min-w-0 items-center gap-3">
          <span className="min-w-0 flex-1 truncate text-fg">{helper.title}</span>
          <span className="shrink-0">{helper.model}</span>
        </div>
      ))}
    </div>
  );
}

/** Mounts only while the card is open, so a running worker's clock never ticks its link. */
function WorkerCard({ threadId }: { readonly threadId: string }) {
  const summary = useWorkerSummary(threadId);
  if (summary.kind !== "found") {
    return (
      <p className="text-label text-fg-muted">
        {summary.kind === "loading"
          ? "Loading details…"
          : "Thread not found. It may have been deleted."}
      </p>
    );
  }

  const { name, title, look, mood, status, model, clock, helpers } = summary.details;
  return (
    <div data-worker-card="" className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2 text-label">
        <WorkerFace look={look} size="row" mood={mood} />
        <span className="min-w-0 flex-1 truncate text-fg-muted">{name}</span>
        <span className={cn("shrink-0", STATUS_TONE[status.tone])}>{status.text}</span>
      </div>
      {title !== name && (
        <p className="line-clamp-2 text-body leading-snug font-medium text-fg">{title}</p>
      )}
      {(model !== null || clock !== null) && (
        <div className="flex min-w-0 items-center gap-1.5 text-label text-fg-muted">
          {model?.provider !== undefined && (
            <BrandLogo brand={model.provider} className="size-3.5 shrink-0" />
          )}
          {model !== null && <span className="truncate">{model.name}</span>}
          {clock !== null && <WorkerElapsed {...clock} />}
        </div>
      )}
      {helpers.length > 0 && <Helpers helpers={helpers} />}
    </div>
  );
}

export function WorkerHoverCard({
  threadId,
  trigger,
}: {
  readonly threadId: string;
  readonly trigger: ReactElement;
}) {
  return (
    <HoverCard side="bottom" className="w-[min(20rem,calc(100vw-1.5rem))]" trigger={trigger}>
      <WorkerCard threadId={threadId} />
    </HoverCard>
  );
}
