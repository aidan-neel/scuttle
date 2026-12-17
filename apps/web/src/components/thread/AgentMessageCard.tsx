import {
  ArrowDownLeft as ArrowDownLeftIcon,
  ArrowUpRight as ArrowUpRightIcon,
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  DangerCircle as DangerCircleIcon,
  Navigation as NavigationIcon,
  Rewind as RewindIcon,
} from "@mynaui/icons-react";
import type { Agent, AgentDelegation, Thread } from "@scuttle/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useId, useState } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { BOT_COLOR_SWATCHES } from "@/components/ui/botIdenticonShapes.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { formatClockTime } from "@/lib/format.ts";
import { useLiveNow } from "@/lib/liveClock.ts";
import { elapsedSince, formatLiveElapsed } from "@/lib/livePresence.ts";
import { crossfade, fadeSwap, spring, textSwap } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { useOptionalWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  type AgentDirectory,
  type InboundAgentMessage,
  messagePreviewLine,
  outboundActionCopy,
  type ResolvedCounterparty,
  resolveAgentCounterparty,
  type SentAgentMessage,
} from "./agentMessageModel.ts";
import { MarkdownView } from "./MarkdownView.tsx";

const EMPTY_AGENTS: ReadonlyArray<Agent> = [];
const EMPTY_THREADS: ReadonlyArray<Thread> = [];
const EMPTY_WORK: Readonly<
  Record<string, { readonly delegations: ReadonlyArray<AgentDelegation> }>
> = {};
const MIN_DURATION_MS = 1000;

function useAgentDirectory(): AgentDirectory {
  const agents = useOptionalWorkspaceSelector((s) => s.agents, EMPTY_AGENTS);
  const threads = useOptionalWorkspaceSelector((s) => s.threads, EMPTY_THREADS);
  const agentWork = useOptionalWorkspaceSelector((s) => s.agentWork, EMPTY_WORK);
  return { agents, threads, agentWork };
}

function SendingClock({ since }: { readonly since: string }) {
  const now = useLiveNow(true);
  return (
    <span className="shrink-0 text-meta text-fg-faint tabular-nums">
      {formatLiveElapsed(elapsedSince(since, now))}
    </span>
  );
}

function CounterpartyBadge({
  counterparty,
  direction,
  steer,
  status,
  reduced,
}: {
  readonly counterparty: ResolvedCounterparty;
  readonly direction: "inbound" | "outbound";
  readonly steer: boolean;
  readonly status?: SentAgentMessage["status"];
  readonly reduced: boolean;
}) {
  const ArrowIcon = steer
    ? NavigationIcon
    : direction === "inbound"
      ? ArrowDownLeftIcon
      : ArrowUpRightIcon;

  if (status === "sending") {
    return (
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
        <DotSpinner variant="working" label="Sending" className="size-3" />
      </span>
    );
  }

  if (status === "failed") {
    return (
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-danger/10 text-danger">
        <Icon icon={DangerCircleIcon} className="size-3.5" />
      </span>
    );
  }

  if (counterparty.avatar !== undefined) {
    return (
      <span className="relative flex size-6 shrink-0 items-center justify-center">
        <BotIdenticon avatar={counterparty.avatar} size="row" />
        <span
          aria-hidden
          className={cn(
            "absolute -right-1 -bottom-0.5 grid size-3.5 place-items-center rounded-full border border-panel bg-surface text-fg-secondary shadow-2xs",
            direction === "outbound" &&
              !reduced &&
              "transition-transform duration-150 ease-out group-hover/agent-msg:translate-x-[1px] group-hover/agent-msg:-translate-y-[1px]",
          )}
        >
          <Icon icon={ArrowIcon} className="size-2.5" />
        </span>
      </span>
    );
  }

  return (
    <motion.span
      aria-hidden
      initial={
        reduced
          ? false
          : direction === "inbound"
            ? { opacity: 0.6, x: -3, y: -3 }
            : { opacity: 0.6, x: -2, y: 2 }
      }
      animate={{ opacity: 1, x: 0, y: 0 }}
      transition={spring.snappy}
      className={cn(
        "grid size-6 shrink-0 place-items-center rounded-full",
        steer
          ? "bg-attention/12 text-attention"
          : direction === "inbound"
            ? "bg-primary/10 text-primary"
            : "bg-fg/[0.06] text-fg-secondary",
      )}
    >
      <Icon
        icon={ArrowIcon}
        className={cn(
          "size-3.5",
          direction === "outbound" &&
            !reduced &&
            "transition-transform duration-150 ease-out group-hover/agent-msg:translate-x-[1.5px] group-hover/agent-msg:-translate-y-[1.5px]",
        )}
      />
    </motion.span>
  );
}

interface ReceivedAgentMessageProps {
  readonly message: InboundAgentMessage;
  readonly startedAt: string;
  readonly entering?: boolean;
  readonly lead?: boolean;
  readonly onRewind?: (() => void) | undefined;
}

export function ReceivedAgentMessage({
  message,
  startedAt,
  entering = false,
  lead = false,
  onRewind,
}: ReceivedAgentMessageProps) {
  const reduced = useReducedMotion() === true;
  const directory = useAgentDirectory();
  const counterparty = resolveAgentCounterparty(message.rawAuthor, directory);
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  const isSteer = message.kind === "steer";
  const hasBody = message.body.trim().length > 0;
  const clock = formatClockTime(startedAt);
  const accentColor =
    counterparty.avatar !== undefined
      ? BOT_COLOR_SWATCHES[counterparty.avatar.color].body
      : undefined;

  return (
    <motion.div
      data-user-message=""
      data-agent-message="received"
      initial={entering ? (reduced ? { opacity: 0 } : { opacity: 0, x: -10, scale: 0.985 }) : false}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      transition={reduced ? crossfade : spring.smooth}
      className={cn("group/prompt relative", lead ? "mb-3 ml-8" : "mb-5")}
    >
      <div
        data-user-bubble=""
        style={accentColor ? { borderLeftColor: accentColor } : undefined}
        className={cn(
          "overflow-hidden rounded-card border border-edge border-l-2 bg-panel/75 shadow-2xs transition-colors duration-(--dur-hover)",
          !accentColor && (isSteer ? "border-l-attention/70" : "border-l-primary/60"),
        )}
      >
        <div className="flex items-center gap-2.5 px-3 py-2">
          <CounterpartyBadge
            counterparty={counterparty}
            direction="inbound"
            steer={isSteer}
            reduced={reduced}
          />
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {isSteer ? (
              <p data-steer="" className="min-w-0 truncate text-label text-fg-muted">
                Steer from <span className="font-medium text-fg">{counterparty.label}</span>
              </p>
            ) : (
              <p className="min-w-0 truncate text-label text-fg-muted">
                Received message from{" "}
                <span className="font-medium text-fg">{counterparty.label}</span>
              </p>
            )}
            {counterparty.subtitle && (
              <span className="shrink-0 rounded-full bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none text-fg-muted">
                {counterparty.subtitle}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {clock.length > 0 && (
              <span className="text-meta text-fg-faint tabular-nums select-none">{clock}</span>
            )}
            {onRewind && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Rewind to before this message"
                title="Rewind to before this message"
                onClick={onRewind}
                className="opacity-0 transition-opacity duration-(--dur-hover) group-hover/prompt:opacity-100 focus-visible:opacity-100 active:scale-[0.94] [@media(hover:none)]:opacity-100"
              >
                <Icon icon={RewindIcon} />
              </Button>
            )}
            {hasBody && (
              <button
                type="button"
                tabIndex={0}
                aria-expanded={open}
                aria-controls={bodyId}
                aria-label={open ? "Collapse received message" : "Expand received message"}
                onClick={() => setOpen((prev) => !prev)}
                className="grid size-6 place-items-center rounded-control text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
              >
                <motion.span
                  aria-hidden
                  animate={{ rotate: open ? 180 : 0 }}
                  transition={reduced ? crossfade : spring.snappy}
                  className="inline-flex"
                >
                  <Icon icon={ChevronDownIcon} className="size-3.5" />
                </motion.span>
              </button>
            )}
          </div>
        </div>

        <AnimatePresence initial={false}>
          {hasBody && open && (
            <HeightReveal id={bodyId}>
              <div className="border-t border-edge/70 px-3.5 py-2.5 text-[0.875rem] leading-[1.55] text-fg">
                <MarkdownView content={message.body} />
              </div>
            </HeightReveal>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

function SentAgentMessageCard({
  item,
  directory,
  liveMount,
}: {
  readonly item: SentAgentMessage;
  readonly directory: AgentDirectory;
  readonly liveMount: boolean;
}) {
  const reduced = useReducedMotion() === true;
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const counterparty = resolveAgentCounterparty(item.rawTarget, directory);
  const hasBody = item.body.length > 0;
  const preview = hasBody ? messagePreviewLine(item.body) : "";
  const actionCopy = outboundActionCopy(item.verb, item.status);
  const swap = reduced ? fadeSwap : textSwap;
  const sending = item.status === "sending";
  const failed = item.status === "failed";

  return (
    <HeightReveal as="li" arrives={liveMount ? "reveal" : "in-place"}>
      <motion.div
        data-agent-message="sent"
        data-agent-message-status={item.status}
        initial={
          liveMount ? (reduced ? { opacity: 0 } : { opacity: 0, x: 10, scale: 0.985 }) : false
        }
        animate={{ opacity: 1, x: 0, scale: 1 }}
        transition={reduced ? crossfade : spring.smooth}
        className={cn(
          "overflow-hidden rounded-card border bg-panel/60 transition-colors duration-(--dur-hover)",
          failed
            ? "border-danger/35 bg-danger/[0.04]"
            : sending
              ? "border-primary/30 bg-panel/80"
              : "border-edge hover:bg-panel/85",
        )}
      >
        <button
          type="button"
          tabIndex={0}
          disabled={!hasBody}
          aria-expanded={hasBody ? open : undefined}
          aria-controls={hasBody ? bodyId : undefined}
          onClick={() => hasBody && setOpen((prev) => !prev)}
          className="group/agent-msg flex w-full items-center gap-2.5 px-3 py-2 text-left outline-none enabled:cursor-pointer focus-visible:shadow-focus"
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={item.status}
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.72, rotate: -12 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.72 }}
              transition={reduced ? crossfade : spring.snappy}
              className="inline-flex shrink-0"
            >
              <CounterpartyBadge
                counterparty={counterparty}
                direction="outbound"
                steer={item.verb === "steer"}
                status={item.status}
                reduced={reduced}
              />
            </motion.span>
          </AnimatePresence>

          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex min-w-0 items-center gap-1.5">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={`${item.status}:${actionCopy}`}
                  {...swap}
                  className={cn(
                    "min-w-0 truncate text-label leading-5",
                    failed ? "text-danger" : "text-fg-muted",
                  )}
                >
                  <Shimmer active={sending}>
                    <span>
                      {`${actionCopy} `}
                      <span className={cn("font-medium", failed ? "text-danger" : "text-fg")}>
                        {counterparty.label}
                      </span>
                    </span>
                  </Shimmer>
                </motion.span>
              </AnimatePresence>
              {counterparty.subtitle && (
                <span className="shrink-0 rounded-full bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none text-fg-muted">
                  {counterparty.subtitle}
                </span>
              )}
            </span>
            <AnimatePresence initial={false}>
              {!open && preview.length > 0 && (
                <motion.span
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={crossfade}
                  className="truncate text-meta leading-4 text-fg-faint"
                >
                  {preview}
                </motion.span>
              )}
            </AnimatePresence>
          </span>

          <span className="flex shrink-0 items-center gap-1.5">
            {sending ? (
              <SendingClock since={item.startedAt} />
            ) : (
              <>
                {item.durationMs !== null && item.durationMs >= MIN_DURATION_MS && (
                  <span className="text-meta text-fg-faint tabular-nums">
                    {formatLiveElapsed(item.durationMs)}
                  </span>
                )}
                {item.status === "sent" && (
                  <motion.span
                    aria-hidden
                    initial={liveMount && !reduced ? { opacity: 0, scale: 0.6 } : false}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={reduced ? crossfade : spring.snappy}
                    className="grid size-4.5 place-items-center rounded-full bg-fg/[0.06] text-fg-muted"
                  >
                    <Icon icon={CheckIcon} className="size-2.5" />
                  </motion.span>
                )}
              </>
            )}
            {hasBody && (
              <motion.span
                aria-hidden
                animate={{ rotate: open ? 180 : 0 }}
                transition={reduced ? crossfade : spring.snappy}
                className="inline-flex text-fg-faint transition-colors group-hover/agent-msg:text-fg-muted"
              >
                <Icon icon={ChevronDownIcon} className="size-3.5" />
              </motion.span>
            )}
          </span>
        </button>

        <AnimatePresence initial={false}>
          {hasBody && open && (
            <HeightReveal id={bodyId}>
              <div className="border-t border-edge/70 px-3.5 py-2.5 text-[0.84375rem] leading-[1.55] text-fg-secondary">
                <MarkdownView content={item.body} />
              </div>
            </HeightReveal>
          )}
        </AnimatePresence>
      </motion.div>
    </HeightReveal>
  );
}

export function SentAgentMessageList({
  messages,
  liveMount = false,
  className,
}: {
  readonly messages: ReadonlyArray<SentAgentMessage>;
  readonly liveMount?: boolean;
  readonly className?: string | undefined;
}) {
  const directory = useAgentDirectory();
  if (messages.length === 0) return null;

  return (
    <ol
      aria-label="Messages sent to agents"
      className={cn("my-1.5 flex flex-col gap-1.5", className)}
    >
      <AnimatePresence initial={false}>
        {messages.map((item) => (
          <SentAgentMessageCard
            key={item.id}
            item={item}
            directory={directory}
            liveMount={liveMount}
          />
        ))}
      </AnimatePresence>
    </ol>
  );
}
