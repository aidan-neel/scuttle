import {
  type FocusEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { memberSeparator } from "@/components/agents/crewModel.ts";
import { InlineReveal, InlineShow, InlineSwap } from "@/components/agents/InlineMotion.tsx";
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

const WORKER = "data-waiting-worker";

function WorkerLinks({ workers }: { readonly workers: ReadonlyArray<WaitingWorker> }) {
  return (
    <AnimatePresence initial={false}>
      {workers.map((worker, index) => (
        <InlineReveal key={worker.threadId}>
          <span data-waiting-worker={worker.threadId}>
            <InlineSwap text={memberSeparator(index, workers.length)}>
              {memberSeparator(index, workers.length)}
            </InlineSwap>
            <SubagentInlineLink
              threadId={worker.threadId}
              glyph="none"
              label={
                <span className="inline-block max-w-64 truncate align-bottom">{worker.label}</span>
              }
            />
          </span>
        </InlineReveal>
      ))}
    </AnimatePresence>
  );
}

/**
 * A worker that moves between the running and asking lists remounts its link, and one that
 * leaves takes its link with it. Either drops focus to <body>; this puts it back on that worker's
 * link, or on the composer once the worker is gone.
 */
function useWorkerFocus(waiting: WaitingOn, returnFocusId: string) {
  const group = useRef<HTMLDivElement | null>(null);
  const focused = useRef<string | null>(null);

  useLayoutEffect(() => {
    const threadId = focused.current;
    const leaving = document.activeElement?.closest("[data-leaving]") != null;
    if (threadId === null || !(leaving || focusIsLost())) return;
    const link = [
      ...(group.current?.querySelectorAll<HTMLElement>(
        `[${WORKER}="${CSS.escape(threadId)}"] :is(a, button)`,
      ) ?? []),
    ].find((node) => node.closest("[data-leaving]") === null);
    if (link !== undefined) {
      link.focus({ preventScroll: true });
      return;
    }
    focused.current = null;
    returnFocusToComposer(returnFocusId);
  }, [waiting, returnFocusId]);

  return {
    ref: group,
    onFocus: (event: FocusEvent<HTMLDivElement>) => {
      focused.current = event.target.closest(`[${WORKER}]`)?.getAttribute(WORKER) ?? null;
    },
    onBlur: (event: FocusEvent<HTMLDivElement>) => {
      if (event.relatedTarget !== null || event.target.isConnected) focused.current = null;
    },
  };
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
  const workerFocus = useWorkerFocus(waiting, returnFocusId);

  return (
    <div
      {...workerFocus}
      role="group"
      aria-label="Waiting on workers"
      className={cn("text-center text-label leading-relaxed text-fg-muted", className)}
    >
      {elapsed === undefined && (
        <span aria-hidden className="mr-2 inline-block align-[-0.125em]">
          <DotSpinner variant="working" label="Waiting" className="size-[0.875rem]" />
        </span>
      )}
      <InlineShow when={waiting.running.length > 0}>Waiting on </InlineShow>
      <WorkerLinks workers={waiting.running} />
      <InlineShow when={waiting.running.length > 0 && waiting.asking.length > 0}> · </InlineShow>
      <WorkerLinks workers={waiting.asking} />
      <InlineShow when={waiting.asking.length > 0}>
        {" "}
        <InlineSwap text={askingText(waiting.asking.length)}>
          {askingText(waiting.asking.length)}
        </InlineSwap>
      </InlineShow>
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
