import {
  ChevronRight as ChevronRightIcon,
  Cog as CogIcon,
  DangerCircle as DangerCircleIcon,
  File as FileIcon,
  Minimize as MinimizeIcon,
  Search as SearchIcon,
  Sparkles as SparklesIcon,
  Terminal as TerminalIcon,
} from "@mynaui/icons-react";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import { use, useId, useState } from "react";
import { CopyCodeButton } from "@/components/account/CopyCodeButton.tsx";
import { ToolPhrase } from "@/components/ui/CodePill.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { RollingText } from "@/components/ui/RollingText.tsx";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { elapsedSince, formatLiveElapsed } from "@/lib/livePresence.ts";
import { crossfade } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { CompactingNoticeContext, CompactingRow } from "./CompactingRow.tsx";
import { TurnFailureMessage } from "./TurnFailure.tsx";
import { WorkContract } from "./WorkContract.tsx";
import { useWorkReveal, type WorkReveal } from "./workReveal.ts";

const STATUS_LEAD: Record<ThreadTurn["status"], string> = {
  running: "Working for",
  completed: "Worked for",
  interrupted: "Stopped after",
  failed: "Failed after",
};

const STEP_ICON: Record<ActivityItem["kind"], typeof FileIcon> = {
  thinking: SparklesIcon,
  command: TerminalIcon,
  file: FileIcon,
  search: SearchIcon,
  tool: CogIcon,
  compaction: MinimizeIcon,
  error: DangerCircleIcon,
};

const REVEAL_CLASS: Record<WorkReveal, string> = {
  instant: "",
  hidden: "invisible opacity-0",
  fade: "opacity-100 transition-opacity duration-200 ease-out motion-reduce:transition-none",
};

const failureError = (turn: ThreadTurn): string =>
  turn.status === "failed" ? (turn.error?.trim() ?? "") : "";

const FAILURE_CARD = "w-fit rounded-card border border-edge bg-panel px-3 pt-0.5 pb-2.5";

const headTone = (turn: ThreadTurn, failure: boolean, working: boolean): string => {
  if (failure) return "font-medium text-fg";
  if (turn.status === "failed") return "text-danger/80";
  return working
    ? "text-fg-muted enabled:hover:text-fg-secondary"
    : "text-fg-faint enabled:hover:text-fg-muted";
};

const headLayout = (failure: boolean): string =>
  failure ? "h-7 items-center gap-2" : "h-6 items-center";

const settledMs = (turn: ThreadTurn): number => {
  if (turn.durationMs !== undefined) return turn.durationMs;
  if (turn.completedAt === undefined) return 0;
  return Math.max(0, Date.parse(turn.completedAt) - Date.parse(turn.startedAt));
};

const MIN_RECEIPT_MS = 1000;

const isFailedStep = (step: ActivityItem) => step.status === "failed" || step.kind === "error";

const failedNote = (turn: ThreadTurn): string => {
  if (turn.status !== "completed") return "";
  const failed = turn.activities.filter(isFailedStep).length;
  return failed > 0 ? `, ${failed} failed` : "";
};

const hasCompletedCompaction = (turn: ThreadTurn): boolean =>
  turn.status === "completed" &&
  turn.activities.some(
    (activity) => activity.kind === "compaction" && activity.status === "completed",
  );

const isRunningCompaction = (activity: ActivityItem): boolean =>
  activity.kind === "compaction" && activity.status === "running";

const stepMs = (step: ActivityItem): number | null => {
  if (step.durationMs !== undefined) return step.durationMs;
  if (step.completedAt === undefined) return null;
  return Date.parse(step.completedAt) - Date.parse(step.startedAt);
};

const LIVE_STEP_LIMIT = 6;

function StatusClock({ turn, spinner }: { readonly turn: ThreadTurn; readonly spinner: boolean }) {
  const live = turn.status === "running";
  const now = useLiveNow(live);
  const ms = live ? elapsedSince(turn.startedAt, now) : Math.max(settledMs(turn), MIN_RECEIPT_MS);
  const compactedNote = hasCompletedCompaction(turn) ? " · compacted" : "";

  return (
    <>
      {live && spinner && (
        <DotSpinner variant="working" label="" className="mr-1 size-3.5 text-fg-secondary" />
      )}
      <Shimmer active={live}>
        <span data-work-live={live ? "" : undefined}>
          {`${STATUS_LEAD[turn.status]} `}
          <RollingText text={formatLiveElapsed(ms)} live={live} />
          {compactedNote}
          {failedNote(turn)}
        </span>
      </Shimmer>
    </>
  );
}

function StepClock({ since }: { readonly since: string }) {
  const now = useLiveNow(true);

  return (
    <span data-step-clock="" className="shrink-0 text-fg-faint tabular-nums">
      {formatLiveElapsed(elapsedSince(since, now))}
    </span>
  );
}

function TraceStep({ step, live }: { readonly step: ActivityItem; readonly live: boolean }) {
  const [open, setOpen] = useState(false);
  const detail = step.detail?.trim() ?? "";
  const canExpand = detail.length > 0;
  const failed = isFailedStep(step);
  const took = live ? null : stepMs(step);

  return (
    <li>
      <button
        type="button"
        tabIndex={0}
        disabled={!canExpand}
        aria-expanded={canExpand ? open : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className="group/step flex h-6.5 max-w-full items-center gap-2 rounded-[0.25rem] text-left text-[0.8125rem] leading-[1.125rem] outline-none enabled:cursor-pointer focus-visible:shadow-focus"
      >
        <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
          {live ? (
            <DotSpinner variant="working" label="Running" className="size-3 text-fg-secondary" />
          ) : (
            <Icon
              icon={STEP_ICON[step.kind]}
              className={cn("size-3.5", failed ? "text-danger/80" : "text-fg-faint")}
            />
          )}
        </span>
        <span
          className={cn(
            "min-w-0 truncate transition-colors",
            live
              ? "text-fg-secondary"
              : failed
                ? "text-danger/90"
                : "text-fg-faint group-enabled/step:group-hover/step:text-fg-muted",
          )}
        >
          <ToolPhrase
            phrase={live ? step.activeLabel : step.label}
            pillClassName={live ? "text-fg-secondary" : "text-fg-muted"}
          />
        </span>
        {live && <StepClock since={step.startedAt} />}
        {took !== null && took >= MIN_RECEIPT_MS && (
          <span data-step-took="" className="shrink-0 text-fg-faint tabular-nums">
            {formatLiveElapsed(took)}
          </span>
        )}
      </button>
      <AnimatePresence initial={false}>
        {open && canExpand && (
          <HeightReveal className="overflow-hidden">
            <pre className="mt-1 mb-1.5 ml-6 max-h-48 overflow-auto rounded-control bg-chrome/80 px-3 py-2 font-mono text-[0.75rem] leading-[1.5] whitespace-pre-wrap break-words text-fg-muted">
              {detail}
            </pre>
          </HeightReveal>
        )}
      </AnimatePresence>
    </li>
  );
}

/** While the model thinks, the box stays on its latest words. */
function Thinking({ text, live }: { readonly text: string; readonly live: boolean }) {
  return (
    <div
      data-work-thinking=""
      className={cn(
        "flex flex-col-reverse border-l border-line/80 pl-3",
        live && "max-h-40 overflow-y-auto overscroll-contain",
      )}
    >
      <p className="text-[0.8125rem] leading-[1.6] whitespace-pre-wrap break-words text-fg-muted">
        {text}
      </p>
    </div>
  );
}

/**
 * The row starts collapsed, and opens by itself when the turn fails or waits on the user. Opened
 * while running, it shows the thinking and the latest steps under the clock; once the turn settles
 * it shows the full trace. The user's toggle holds for the rest of the turn.
 *
 * A lead says what it wants the user to know in its messages, so its row leaves the chat when it
 * finishes, unless the user opened it.
 *
 * While the conversation compacts, the row gives way to the compaction notice in its own place and
 * comes back after, so nothing around it moves. A lead's row sits above its messages, so there the
 * notice shows at the end of the conversation instead.
 */
export function WorkProgress({
  turn,
  sender,
  pendingSecret = false,
}: {
  readonly turn: ThreadTurn;
  readonly sender?: string | undefined;
  readonly pendingSecret?: boolean;
}) {
  const inLeadChat = sender !== undefined;
  const [toggled, setToggled] = useState<boolean | null>(null);
  const panelId = useId();
  const working = turn.status === "running";
  const [mountedRunning] = useState(working);
  const allSteps = turn.activities.filter(
    (activity) => activity.kind !== "thinking" && !isRunningCompaction(activity),
  );
  const waiting =
    working && (pendingSecret || turn.approvals.some((item) => item.status === "pending"));
  const open = toggled ?? (waiting || turn.status === "failed");
  const live = working && allSteps.length > 0;
  const thinking = turn.thinkingText.trim();
  const steps = live ? allSteps.slice(-LIVE_STEP_LIMIT) : allSteps;
  const earlier = allSteps.length - steps.length;
  const hasTrace = allSteps.length > 0 || thinking.length > 0;
  const shown = open && hasTrace;
  const notice = use(CompactingNoticeContext);
  const compacting = working ? notice : null;
  const reveal = useWorkReveal(turn, waiting, inLeadChat);
  const error = failureError(turn);
  const failure = error.length > 0;

  if (inLeadChat && turn.status === "completed" && toggled === null) {
    // Keep the live row's space so the reply and closing approval stay anchored.
    return mountedRunning ? <div aria-hidden="true" className="h-6" /> : null;
  }

  return (
    <div
      data-work-row={working ? "working" : "receipt"}
      data-work-reveal={reveal}
      data-turn-failure={failure ? "" : undefined}
      aria-hidden={reveal === "hidden" ? true : undefined}
      className={cn(
        REVEAL_CLASS[reveal],
        failure && FAILURE_CARD,
        failure && (sender ? "ml-9 max-w-[min(calc(100%-2.25rem),38rem)]" : "max-w-full"),
        !failure && sender && "ml-9 max-w-[38rem]",
      )}
    >
      <div className={cn("relative flex", headLayout(failure))}>
        <AnimatePresence initial={false}>
          {compacting !== null && !inLeadChat && (
            <motion.div
              key="compacting"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={crossfade}
              className="absolute inset-0 flex items-center"
            >
              <CompactingRow notice={compacting} />
            </motion.div>
          )}
        </AnimatePresence>
        {failure && <Icon icon={DangerCircleIcon} className="size-3.5 shrink-0 text-danger" />}
        <div
          data-work-head=""
          inert={compacting !== null}
          className={cn(
            "flex min-w-0 items-center whitespace-nowrap transition-opacity duration-150 ease-out motion-reduce:transition-none",
            compacting !== null && "opacity-0",
          )}
        >
          <button
            type="button"
            tabIndex={0}
            disabled={!hasTrace}
            aria-expanded={hasTrace ? open : undefined}
            aria-controls={hasTrace ? panelId : undefined}
            onClick={() => setToggled(!open)}
            className={cn(
              "inline-flex max-w-full min-w-0 items-center rounded-[0.25rem] text-[0.8125rem] leading-[1.125rem] font-normal outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
              headTone(turn, failure, working),
              "enabled:cursor-pointer",
            )}
          >
            <span className="flex shrink-0 items-center gap-1">
              {waiting ? (
                "Waiting for an answer"
              ) : (
                <StatusClock turn={turn} spinner={!inLeadChat} />
              )}
            </span>
            {compacting === null && turn.status !== "completed" && (
              <WorkContract turn={turn} showStep={!shown && !waiting} />
            )}
            {hasTrace && (
              <Icon
                icon={ChevronRightIcon}
                className={cn(
                  "ml-1 size-3 shrink-0 transition-transform duration-(--dur-hover) motion-reduce:transition-none",
                  open && "rotate-90",
                )}
              />
            )}
          </button>
        </div>
        {failure && (
          <div className="ml-auto flex pl-4">
            <CopyCodeButton code={error} label="Copy error" />
          </div>
        )}
      </div>

      <AnimatePresence initial={false}>
        {failure && (
          <HeightReveal key="failure" className="overflow-hidden">
            <TurnFailureMessage error={error} />
          </HeightReveal>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {shown && (
          <HeightReveal id={panelId} className="overflow-hidden">
            <div
              data-work-steps={live ? "live" : "trace"}
              className={cn(
                "flex flex-col gap-1 pt-1",
                failure && "mt-2.5 border-t border-line pt-2",
              )}
            >
              {thinking.length > 0 && <Thinking text={thinking} live={working} />}
              {earlier > 0 && (
                <p className="pl-6 text-[0.75rem] leading-[1.125rem] text-fg-faint tabular-nums">
                  {earlier === 1 ? "1 earlier step" : `${earlier} earlier steps`}
                </p>
              )}
              {steps.length > 0 && (
                <ol className="flex flex-col">
                  {steps.map((step) => (
                    <TraceStep
                      key={step.id}
                      step={step}
                      live={working && step.status === "running"}
                    />
                  ))}
                </ol>
              )}
            </div>
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
