import {
  ChevronRight as ChevronRightIcon,
  Cog as CogIcon,
  DangerCircle as DangerCircleIcon,
  File as FileIcon,
  Search as SearchIcon,
  Sparkles as SparklesIcon,
  Terminal as TerminalIcon,
} from "@mynaui/icons-react";
import type { ActivityItem, ThreadLive, ThreadTurn } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { useId, useState } from "react";
import { CopyCodeButton } from "@/components/account/CopyCodeButton.tsx";
import { ToolPhrase } from "@/components/ui/CodePill.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { RollingText } from "@/components/ui/RollingText.tsx";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { elapsedSince, formatLiveElapsed } from "@/lib/livePresence.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils";
import { TurnFailureMessage } from "./TurnFailure.tsx";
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
  compaction: SparklesIcon,
  error: DangerCircleIcon,
};

export const resolveLiveStepSummary = (turn: ThreadTurn): string | null => {
  if (turn.status !== "running") return null;
  const pendingApproval = turn.approvals.find((approval) => approval.status === "pending");
  if (pendingApproval !== undefined) {
    const title = pendingApproval.title.trim();
    return title.length > 0 ? `Waiting on you · ${title}` : "Waiting on your input";
  }
  for (let i = turn.activities.length - 1; i >= 0; i -= 1) {
    const activity = turn.activities[i];
    if (activity === undefined || activity.kind === "thinking") continue;
    if (activity.status === "running") {
      return activity.activeLabel.trim() || activity.label.trim() || null;
    }
  }
  for (let i = turn.activities.length - 1; i >= 0; i -= 1) {
    const activity = turn.activities[i];
    if (activity === undefined || activity.kind === "thinking") continue;
    const text = activity.label.trim();
    if (text.length > 0) return text;
  }
  return null;
};

export const resolveActivityLine = (
  turn: ThreadTurn,
  live: ThreadLive | undefined,
): string | null => {
  if (turn.status !== "running") return null;
  const waitingOnYou = turn.approvals.some((approval) => approval.status === "pending");
  if (!waitingOnYou && live?.activity.kind === "tool") {
    const text = (live.activity.note ?? live.activity.phrase).trim();
    if (text.length > 0) return text;
  }
  return resolveLiveStepSummary(turn);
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

const headLayout = (row: {
  readonly failure: boolean;
  readonly receipt: boolean;
  readonly sender: string | undefined;
}): string => {
  if (row.failure) return "items-center gap-2";
  const align = row.sender ? "ml-11" : "justify-center";

  return row.receipt ? `relative top-0.5 items-end ${align}` : `items-center ${align}`;
};

const settledMs = (turn: ThreadTurn): number => {
  if (turn.durationMs !== undefined) return turn.durationMs;
  if (turn.completedAt === undefined) return 0;
  return Math.max(0, Date.parse(turn.completedAt) - Date.parse(turn.startedAt));
};

const MIN_RECEIPT_MS = 1000;

const isFailedStep = (step: ActivityItem) => step.status === "failed" || step.kind === "error";

const failedCount = (turn: ThreadTurn) => turn.activities.filter(isFailedStep).length;

const failedNote = (turn: ThreadTurn): string => {
  if (turn.status !== "completed") return "";
  const failed = failedCount(turn);
  return failed > 0 ? `, ${failed} failed` : "";
};

const stepMs = (step: ActivityItem): number | null => {
  if (step.durationMs !== undefined) return step.durationMs;
  if (step.completedAt === undefined) return null;
  return Date.parse(step.completedAt) - Date.parse(step.startedAt);
};

const LIVE_STEP_LIMIT = 6;

function StatusClock({ turn }: { readonly turn: ThreadTurn }) {
  const live = turn.status === "running";
  const now = useLiveNow(live);
  const ms = live ? elapsedSince(turn.startedAt, now) : Math.max(settledMs(turn), MIN_RECEIPT_MS);

  return (
    <Shimmer active={live}>
      <span data-work-live={live ? "" : undefined}>
        {`${STATUS_LEAD[turn.status]} `}
        <RollingText text={formatLiveElapsed(ms)} live={live} />
        {failedNote(turn)}
      </span>
    </Shimmer>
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

/**
 * The row starts collapsed. Opened while running, it lists the latest steps under the clock; once
 * the turn settles it shows the full trace. The user's toggle holds for the rest of the turn.
 */
export function WorkProgress({
  turn,
  sender,
}: {
  readonly turn: ThreadTurn;
  readonly sender?: string | undefined;
}) {
  const receipt = turn.status === "completed" && sender !== undefined;
  const [toggled, setToggled] = useState<boolean | null>(null);
  const panelId = useId();
  const working = turn.status === "running";
  const allSteps = turn.activities.filter((activity) => activity.kind !== "thinking");
  const open = toggled ?? false;
  const live = working && allSteps.length > 0;
  const thinking = live ? "" : turn.thinkingText.trim();
  const steps = live ? allSteps.slice(-LIVE_STEP_LIMIT) : allSteps;
  const earlier = allSteps.length - steps.length;
  const hasTrace = allSteps.length > 0 || turn.thinkingText.trim().length > 0;
  const failed = receipt ? failedCount(turn) : 0;
  const shown = open && (steps.length > 0 || thinking.length > 0);
  const reveal = useWorkReveal(turn);
  const threadLive = useThreadLive(working ? turn.threadId : undefined);
  const activity = open ? null : resolveActivityLine(turn, threadLive);
  const error = failureError(turn);
  const failure = error.length > 0;

  return (
    <div
      data-work-row={working ? "working" : "receipt"}
      data-work-reveal={reveal}
      data-turn-failure={failure ? "" : undefined}
      aria-hidden={reveal === "hidden" ? true : undefined}
      className={cn(
        REVEAL_CLASS[reveal],
        failure && FAILURE_CARD,
        failure && (sender ? "ml-8 max-w-[min(calc(100%-2rem),38rem)]" : "max-w-full"),
      )}
    >
      <div className={cn("flex h-7", headLayout({ failure, receipt, sender }))}>
        {failure && <Icon icon={DangerCircleIcon} className="size-3.5 shrink-0 text-danger" />}
        {(hasTrace || !receipt) && (
          <div data-work-head="" className="flex min-w-0 items-center">
            <button
              type="button"
              tabIndex={0}
              disabled={!hasTrace}
              aria-expanded={hasTrace ? open : undefined}
              aria-controls={hasTrace ? panelId : undefined}
              onClick={() => setToggled(!open)}
              className={cn(
                "inline-flex max-w-full items-center gap-1 rounded-[0.25rem] text-[0.8125rem] leading-[1.125rem] font-normal outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
                headTone(turn, failure, working),
                "enabled:cursor-pointer",
              )}
            >
              {receipt ? <span className="truncate">Activity</span> : <StatusClock turn={turn} />}
              {hasTrace && (
                <Icon
                  icon={ChevronRightIcon}
                  className={cn(
                    "size-3 shrink-0 transition-transform duration-(--dur-hover) motion-reduce:transition-none",
                    open && "rotate-90",
                  )}
                />
              )}
            </button>
          </div>
        )}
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
        {activity !== null && (
          <HeightReveal key="activity" className="overflow-hidden">
            <p
              data-work-activity=""
              className="flex min-w-0 pt-0.5 pb-1 text-[0.8125rem] leading-[1.125rem] text-fg-muted"
            >
              <Shimmer active className="max-w-full min-w-0">
                <span className="truncate">
                  <ToolPhrase phrase={activity} pillClassName="text-fg-secondary" />
                </span>
              </Shimmer>
            </p>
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
              {thinking.length > 0 && (
                <p className="border-l border-line/80 pl-3 text-[0.8125rem] leading-[1.6] whitespace-pre-wrap break-words text-fg-muted">
                  {thinking}
                </p>
              )}
              {failed > 0 && (
                <p
                  data-work-failed=""
                  className="pl-6 text-[0.75rem] leading-[1.125rem] text-danger/80 tabular-nums"
                >
                  {failed === 1 ? "1 step failed" : `${failed} steps failed`}
                </p>
              )}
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
