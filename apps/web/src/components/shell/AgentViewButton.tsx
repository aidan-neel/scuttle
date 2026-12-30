import type { WorkspaceTarget } from "@scuttle/client-runtime";
import { useState } from "react";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { useGlance } from "@/lib/useGlance.ts";
import { cn } from "@/lib/utils";
import { AGENT_VIEW_SLOT, type AgentView } from "./agentViews.ts";
import { LazyAgentViewDialog } from "./lazyDialogs.ts";

const THUMBNAIL_REFRESH_MS = 4_000;

export function AgentViewButton({
  views,
  target,
  agentName,
  className,
}: {
  readonly views: ReadonlyArray<AgentView>;
  readonly target: WorkspaceTarget;
  readonly agentName: string;
  readonly className: string;
}) {
  const latest = views[0];
  const [watching, setWatching] = useState<{ readonly view: AgentView; readonly open: boolean }>();
  const focus = useOpenerReturnFocus();
  const picture = useGlance(target, latest?.tab.id ?? null, THUMBNAIL_REFRESH_MS);

  return (
    <>
      {latest !== undefined && (
        <button
          type="button"
          tabIndex={0}
          data-agent-view={latest.tab.id}
          aria-label={`Watch ${agentName}’s browser`}
          title={latest.owner === agentName ? "Watch live" : `Watch ${latest.owner} live`}
          onClick={(event) => {
            focus.rememberOpener(event.currentTarget);
            setWatching({ view: latest, open: true });
          }}
          className={cn(
            "absolute top-1/2 -translate-y-1/2 cursor-pointer overflow-hidden rounded-[0.25rem] bg-fg/7 outline-none transition-[filter] duration-(--dur-hover) after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_var(--color-edge-strong)] hover:brightness-125 focus-visible:shadow-focus",
            AGENT_VIEW_SLOT,
            className,
          )}
        >
          {picture !== null && (
            <img
              src={picture}
              alt=""
              draggable={false}
              decoding="sync"
              className="size-full object-cover object-top"
            />
          )}
        </button>
      )}
      {watching !== undefined && (
        <LazyMount when={watching.open} onDismiss={() => setWatching({ ...watching, open: false })}>
          <LazyAgentViewDialog
            start={watching.view}
            views={views}
            target={target}
            open={watching.open}
            onOpenChange={(open) => setWatching({ ...watching, open })}
            returnFocus={focus.returnFocus}
          />
        </LazyMount>
      )}
    </>
  );
}
