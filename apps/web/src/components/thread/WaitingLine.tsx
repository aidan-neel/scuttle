import { Fragment, useEffect, useState } from "react";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import { memberSeparator } from "@/components/agents/crewModel.ts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { LINK_CLASS } from "./HoverCard.tsx";
import { SubagentInlineLink } from "./SubagentInlineLink.tsx";
import {
  askingText,
  describeWaitingOn,
  listWorkers,
  resolveWaitingOn,
  type WaitingOn,
  type WaitingWorker,
} from "./waitingOn.ts";

export function useWaitingOn(thread: Thread, turns: ReadonlyArray<ThreadTurn>): WaitingOn | null {
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const { loadDelegationLinks } = useWorkspaceActions();

  useEffect(() => {
    void loadDelegationLinks();
  }, [syncEpoch, loadDelegationLinks]);

  return resolveWaitingOn({ thread, turns, links });
}

function WorkerLinks({ workers }: { readonly workers: ReadonlyArray<WaitingWorker> }) {
  const [expanded, setExpanded] = useState(false);
  const { listed, hiddenCount } = listWorkers(workers, expanded);
  const collapsible = listWorkers(workers, false).hiddenCount > 0;
  const total = listed.length + (hiddenCount > 0 ? 1 : 0);
  return (
    <>
      {listed.map((worker, index) => (
        <Fragment key={worker.threadId}>
          {memberSeparator(index, total)}
          <SubagentInlineLink
            threadId={worker.threadId}
            glyph="none"
            label={
              <span className="inline-block max-w-64 truncate align-bottom">{worker.label}</span>
            }
          />
        </Fragment>
      ))}
      {collapsible && (
        <>
          {expanded ? " " : memberSeparator(total - 1, total)}
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className={cn(LINK_CLASS, "font-medium")}
          >
            {expanded ? "Show fewer" : `${hiddenCount} more`}
          </button>
        </>
      )}
    </>
  );
}

export function WaitingLine({ waiting }: { readonly waiting: WaitingOn }) {
  return (
    <div
      role="group"
      aria-label="Waiting on workers"
      className="pt-4 text-center text-label leading-relaxed text-fg-muted"
    >
      <span aria-hidden className="mr-2 inline-block align-[-0.125em]">
        <DotSpinner variant="working" label="Waiting" className="size-[0.875rem]" />
      </span>
      {waiting.running.length > 0 && (
        <>
          Waiting on <WorkerLinks workers={waiting.running} />
        </>
      )}
      {waiting.asking.length > 0 && (
        <>
          {waiting.running.length > 0 && " · "}
          <WorkerLinks workers={waiting.asking} /> {askingText(waiting.asking.length)}
        </>
      )}
    </div>
  );
}

/** Keeps the wording from when the wait began, so a settling worker is not read out again. */
export function WaitingAnnouncement({ waiting }: { readonly waiting: WaitingOn | null }) {
  const [announced, setAnnounced] = useState<string | null>(null);
  if (waiting === null && announced !== null) setAnnounced(null);
  if (waiting !== null && announced === null) setAnnounced(describeWaitingOn(waiting));
  return (
    <p role="status" className="sr-only">
      {announced}
    </p>
  );
}
