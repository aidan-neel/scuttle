import {
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  Cog as CogIcon,
  DangerCircle as DangerCircleIcon,
  File as FileIcon,
  Search as SearchIcon,
  Sparkles as SparklesIcon,
  Terminal as TerminalIcon,
} from "@mynaui/icons-react";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useId, useState } from "react";
import { InlineShow } from "@/components/agents/InlineMotion.tsx";
import { ToolPhrase } from "@/components/ui/CodePill.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { RollingText } from "@/components/ui/RollingText.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { elapsedSince, formatLiveElapsed } from "@/lib/livePresence.ts";
import { cn } from "@/lib/utils";
import { LeadMark } from "./LeadMark.tsx";

const STATUS_LEAD: Record<ThreadTurn["status"], { readonly bare: string; readonly join: string }> =
  {
    running: { bare: "Working", join: "for" },
    completed: { bare: "Worked", join: "for" },
    interrupted: { bare: "Stopped", join: "after" },
    failed: { bare: "Failed", join: "after" },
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

const settledMs = (turn: ThreadTurn): number => {
  if (turn.durationMs !== undefined) return turn.durationMs;
  if (turn.completedAt === undefined) return 0;
  return Math.max(0, Date.parse(turn.completedAt) - Date.parse(turn.startedAt));
};

type LiveTurn = Pick<ThreadTurn, "status" | "assistantMessage" | "activities">;

const toolRunning = (turn: LiveTurn) =>
  turn.activities.some((activity) => activity.kind !== "thinking" && activity.status === "running");

/** Whether the turn's work row is its live edge: before the reply's first words or while a tool runs. */
export const workRowLive = (turn: LiveTurn): boolean =>
  turn.status === "running" && (turn.assistantMessage.trim().length === 0 || toolRunning(turn));

/** Ticks while the work row is the live edge, then freezes; the stored duration wins once settled. */
export type WorkPhase =
  | { readonly kind: "working"; readonly since: string }
  | { readonly kind: "receipt"; readonly ms: number };

export function useWorkPhase(turn: ThreadTurn): WorkPhase {
  const running = turn.status === "running";
  const working = workRowLive(turn);
  const replying = running && !working;
  const now = useLiveNow(working);
  const [frozenMs, setFrozenMs] = useState<number | null>(null);
  if (replying && frozenMs === null) setFrozenMs(elapsedSince(turn.startedAt, now));
  if (!replying && frozenMs !== null) setFrozenMs(null);
  if (!running) return { kind: "receipt", ms: settledMs(turn) };
  if (working) return { kind: "working", since: turn.startedAt };
  return { kind: "receipt", ms: frozenMs ?? elapsedSince(turn.startedAt, now) };
}

const settledStatus = (status: ThreadTurn["status"]) =>
  status === "running" ? "completed" : status;

function PhaseText({ turn, phase }: { readonly turn: ThreadTurn; readonly phase: WorkPhase }) {
  const live = phase.kind === "working";
  const now = useLiveNow(live);
  const lead = STATUS_LEAD[live ? "running" : settledStatus(turn.status)];
  const ms = live ? elapsedSince(phase.since, now) : phase.ms;

  return (
    <span data-work-live={live ? "" : undefined}>
      {lead.bare}
      <InlineShow when={live || ms >= 1000}>
        {` ${lead.join} `}
        <RollingText text={formatLiveElapsed(ms)} live={live} />
      </InlineShow>
    </span>
  );
}

function TraceStep({ step, live }: { readonly step: ActivityItem; readonly live: boolean }) {
  const [open, setOpen] = useState(false);
  const detail = step.detail?.trim() ?? "";
  const canExpand = detail.length > 0;
  const failed = step.status === "failed" || step.kind === "error";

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

export function WorkProgress({
  turn,
  lead,
}: {
  readonly turn: ThreadTurn;
  readonly lead?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const phase = useWorkPhase(turn);
  const working = phase.kind === "working";
  const thinking = turn.thinkingText.trim();
  const steps = turn.activities.filter((activity) => activity.kind !== "thinking");
  const hasTrace = steps.length > 0 || thinking.length > 0;
  const marked = lead !== undefined && lead !== null;

  return (
    <div data-work-row={phase.kind}>
      <div className="flex h-7 items-center justify-center">
        <div data-work-head="" className="relative flex min-w-0 items-center">
          {marked && <LeadMark face={lead} />}
          <button
            type="button"
            tabIndex={0}
            disabled={!hasTrace}
            aria-expanded={hasTrace ? open : undefined}
            aria-controls={hasTrace ? panelId : undefined}
            onClick={() => setOpen((prev) => !prev)}
            className={cn(
              "inline-flex max-w-full items-center gap-1 rounded-[0.25rem] text-[0.8125rem] leading-[1.125rem] font-normal outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
              turn.status === "failed"
                ? "text-danger/80"
                : working
                  ? "text-fg-muted enabled:hover:text-fg-secondary"
                  : "text-fg-faint enabled:hover:text-fg-muted",
              "enabled:cursor-pointer",
            )}
          >
            <PhaseText turn={turn} phase={phase} />
            {hasTrace && (
              <Icon
                icon={working ? ChevronDownIcon : ChevronRightIcon}
                className={cn(
                  "size-3 shrink-0 transition-transform duration-(--dur-hover) motion-reduce:transition-none",
                  open && (working ? "rotate-180" : "rotate-90"),
                )}
              />
            )}
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && hasTrace && (
          <HeightReveal id={panelId} className="overflow-hidden">
            <div className="flex flex-col gap-1 pt-1">
              {thinking.length > 0 && (
                <p className="border-l border-line/80 pl-3 text-[0.8125rem] leading-[1.6] whitespace-pre-wrap break-words text-fg-muted">
                  {thinking}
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
