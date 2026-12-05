import { Fragment, type ReactNode, useEffect, useState } from "react";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import { memberSeparator } from "@/components/agents/crewModel.ts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { focusIsLost } from "@/lib/editorReturnFocus.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { returnFocusToComposer } from "./approvalFocus.ts";
import { SubagentInlineLink } from "./SubagentInlineLink.tsx";
import {
  askingText,
  describeWaitingOn,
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
  return workers.map((worker, index) => (
    <Fragment key={worker.threadId}>
      {memberSeparator(index, workers.length)}
      <SubagentInlineLink
        threadId={worker.threadId}
        glyph="none"
        label={<span className="inline-block max-w-64 truncate align-bottom">{worker.label}</span>}
      />
    </Fragment>
  ));
}

// Stop all unmounts once the workers stop, which drops focus to <body> if it held it.
const returnFocusOnUnmount = (returnFocusId: string) => (button: HTMLButtonElement) => () => {
  if (document.activeElement !== button) return;
  queueMicrotask(() => {
    if (!button.isConnected && focusIsLost()) returnFocusToComposer(returnFocusId);
  });
};

export function WaitingLine({
  waiting,
  returnFocusId,
  onStop,
  elapsed,
  className,
}: {
  readonly waiting: WaitingOn;
  readonly returnFocusId: string;
  readonly onStop?: (() => void) | undefined;
  readonly elapsed?: ReactNode;
  readonly className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Waiting on workers"
      className={cn("text-center text-label leading-relaxed text-fg-muted", className)}
    >
      {elapsed === undefined && (
        <span aria-hidden className="mr-2 inline-block align-[-0.125em]">
          <DotSpinner variant="working" label="Waiting" className="size-[0.875rem]" />
        </span>
      )}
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
      {elapsed}
      {onStop !== undefined && (
        <>
          {" · "}
          <button
            ref={returnFocusOnUnmount(returnFocusId)}
            type="button"
            tabIndex={0}
            aria-label="Stop all workers"
            onClick={onStop}
            className="cursor-pointer rounded-chip font-medium text-fg-secondary outline-none hover:text-fg focus-visible:shadow-focus"
          >
            Stop all
          </button>
        </>
      )}
    </div>
  );
}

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
