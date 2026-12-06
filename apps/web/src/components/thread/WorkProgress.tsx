import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";
import { formatElapsedSeconds } from "@/lib/format.ts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { digitTick, spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";

const STATUS_LEAD: Record<ThreadTurn["status"], { readonly bare: string; readonly timed: string }> =
  {
    running: { bare: "Working", timed: "Working for" },
    completed: { bare: "Worked", timed: "Worked for" },
    interrupted: { bare: "Stopped", timed: "Stopped after" },
    failed: { bare: "Failed", timed: "Failed after" },
  };

interface Timed {
  readonly startedAt: string;
  readonly completedAt?: string;
  readonly durationMs?: number;
}

interface ElapsedToken {
  readonly key: string;
  readonly char: string;
  readonly isDigit: boolean;
}

export const formatElapsedTokens = (ms: number): ReadonlyArray<ElapsedToken> => {
  const secs = Math.max(0, Math.floor(ms / 1000));
  const pushDigits = (tokens: ElapsedToken[], prefix: string, value: number) => {
    const str = String(value);
    for (let i = 0; i < str.length; i += 1) {
      tokens.push({ key: `${prefix}-${str.length - 1 - i}`, char: str[i]!, isDigit: true });
    }
  };

  const tokens: ElapsedToken[] = [];
  if (secs < 60) {
    pushDigits(tokens, "s", secs);
    tokens.push({ key: "u-s", char: "s", isDigit: false });
    return tokens;
  }

  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  pushDigits(tokens, "m", mins);
  tokens.push({ key: "u-m", char: "m", isDigit: false });
  if (rem > 0) {
    tokens.push({ key: "sp", char: " ", isDigit: false });
    pushDigits(tokens, "s", rem);
    tokens.push({ key: "u-s", char: "s", isDigit: false });
  }
  return tokens;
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

const elapsedMs = (item: Timed, live: boolean, nowMs: number): number => {
  if (live) return Math.max(0, nowMs - Date.parse(item.startedAt));
  if (item.durationMs !== undefined) return item.durationMs;
  if (item.completedAt === undefined) return 0;
  return Math.max(0, Date.parse(item.completedAt) - Date.parse(item.startedAt));
};

const formatPhaseText = (bare: string, timed: string, ms: number): string =>
  ms >= 1000 ? `${timed} ${formatElapsedSeconds(ms)}` : bare;

function useLiveNow(active: boolean, startedAt: string): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const origin = Date.parse(startedAt);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      const current = Date.now();
      setNow(current);
      const elapsed = Number.isFinite(origin) ? Math.max(0, current - origin) : 0;
      const delay = 1000 - (elapsed % 1000) + 16;
      timer = setTimeout(schedule, delay);
    };
    schedule();
    return () => {
      if (timer !== null) clearTimeout(timer);
    };
  }, [active, startedAt]);
  return now;
}

function TickingSummary({
  bare,
  timed,
  ms,
  live,
}: {
  readonly bare: string;
  readonly timed: string;
  readonly ms: number;
  readonly live: boolean;
}) {
  const reducedMotion = useReducedMotion() === true;
  const summaryText = formatPhaseText(bare, timed, ms);
  const animateDigits = live && !reducedMotion && !isSoftwareRenderer();
  const tokens = animateDigits && ms >= 1000 ? formatElapsedTokens(ms) : null;

  return (
    <>
      <span className="sr-only">{summaryText}</span>
      <span
        aria-hidden
        data-work-live={live ? "" : undefined}
        className={cn(
          "inline-flex items-baseline leading-[1.25] transition-colors duration-300",
          live && "text-fg",
        )}
      >
        {tokens === null ? (
          <span>{summaryText}</span>
        ) : (
          <>
            <span>{timed}&nbsp;</span>
            {tokens.map((token) =>
              token.isDigit ? (
                <span
                  key={token.key}
                  className="relative inline-grid h-[1.25em] overflow-hidden align-baseline leading-[1.25] text-center"
                >
                  <span className="invisible col-start-1 row-start-1">{token.char}</span>
                  <AnimatePresence initial={false}>
                    <motion.span
                      key={token.char}
                      initial={{ y: "100%", opacity: 0 }}
                      animate={{ y: "0%", opacity: 1 }}
                      exit={{ y: "-100%", opacity: 0 }}
                      transition={digitTick}
                      className="col-start-1 row-start-1"
                    >
                      {token.char}
                    </motion.span>
                  </AnimatePresence>
                </span>
              ) : (
                <span key={token.key}>{token.char === " " ? "\u00A0" : token.char}</span>
              ),
            )}
          </>
        )}
      </span>
    </>
  );
}

function TraceStep({
  step,
  live,
  nowMs,
}: {
  readonly step: ActivityItem;
  readonly live: boolean;
  readonly nowMs: number;
}) {
  const [open, setOpen] = useState(false);
  const ms = elapsedMs(step, live, nowMs);
  const detail = step.detail?.trim() ?? "";
  const canExpand = detail.length > 0;
  const failed = step.status === "failed" || step.kind === "error";
  const text = live ? step.activeLabel : step.label;
  const label = ms >= 1000 ? `${text} · ${formatElapsedSeconds(ms)}` : text;

  return (
    <li>
      <button
        type="button"
        tabIndex={0}
        disabled={!canExpand}
        aria-expanded={canExpand ? open : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className="group/step inline-flex max-w-full items-baseline rounded-[0.25rem] py-0.5 text-left text-[0.875rem] leading-[1.5] tabular-nums outline-none enabled:cursor-pointer focus-visible:shadow-focus"
      >
        <span
          className={cn(
            "min-w-0 truncate transition-colors",
            live
              ? "text-fg"
              : failed
                ? "text-danger/90"
                : "text-fg-muted group-enabled/step:group-hover/step:text-fg-secondary",
          )}
        >
          {label}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && canExpand && (
          <HeightReveal className="overflow-hidden">
            <pre className="mt-1 mb-1.5 max-h-48 overflow-auto rounded-control bg-chrome/80 px-3 py-2 font-mono text-[0.78125rem] leading-[1.5] whitespace-pre-wrap break-words text-fg-muted">
              {detail}
            </pre>
          </HeightReveal>
        )}
      </AnimatePresence>
    </li>
  );
}

export function WorkProgress({ turn }: { readonly turn: ThreadTurn }) {
  const running = turn.status === "running";
  const nowMs = useLiveNow(running, turn.startedAt);
  const [open, setOpen] = useState(false);
  const panelId = useId();

  const thinking = turn.thinkingText.trim();
  const toolActivities = turn.activities.filter((activity) => activity.kind !== "thinking");
  const hasTrace = toolActivities.length > 0 || thinking.length > 0;
  const showThinking = thinking.length > 0;

  const ms = elapsedMs(turn, running, nowMs);
  const lead = STATUS_LEAD[turn.status];

  return (
    <div>
      <div className="flex items-center justify-center">
        <button
          type="button"
          tabIndex={0}
          disabled={!hasTrace}
          aria-expanded={hasTrace ? open : undefined}
          aria-controls={hasTrace ? panelId : undefined}
          onClick={() => setOpen((prev) => !prev)}
          className={cn(
            "inline-flex max-w-full items-center rounded-[0.25rem] py-0.5 text-[0.8125rem] leading-[1.5] font-semibold tabular-nums outline-none transition-colors focus-visible:shadow-focus",
            turn.status === "failed" ? "text-danger/80" : "text-fg-muted",
            "enabled:cursor-pointer enabled:hover:text-fg-secondary",
          )}
        >
          <AnimatePresence initial={false}>
            {running && (
              <motion.span
                key="spinner"
                aria-hidden
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: "auto", opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={spring.snappy}
                className="flex shrink-0 overflow-x-clip"
              >
                <span className="flex pr-1.5">
                  <DotSpinner variant="working" label="Working" className="size-3" />
                </span>
              </motion.span>
            )}
          </AnimatePresence>
          <span className="shrink-0">
            <TickingSummary bare={lead.bare} timed={lead.timed} ms={ms} live={running} />
          </span>
        </button>
      </div>

      <AnimatePresence initial={false}>
        {open && hasTrace && (
          <HeightReveal id={panelId} className="overflow-hidden">
            <div className="mt-3 space-y-2">
              {showThinking && (
                <p className="border-l border-line/80 pl-3 text-[0.875rem] leading-[1.6] whitespace-pre-wrap break-words text-fg-muted">
                  {thinking}
                </p>
              )}
              {toolActivities.length > 0 && (
                <ol className="flex flex-col gap-1">
                  {toolActivities.map((step) => (
                    <TraceStep
                      key={step.id}
                      step={step}
                      live={running && step.status === "running"}
                      nowMs={nowMs}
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
