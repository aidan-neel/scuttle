import {
  ArrowDownLeft as ArrowDownLeftIcon,
  ArrowUpRight as ArrowUpRightIcon,
  Rewind as RewindIcon,
} from "@mynaui/icons-react";
import type { Agent, DelegationLink, Thread } from "@scuttle/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, use, useId, useState } from "react";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { WorkerFace } from "@/components/agents/WorkerFace.tsx";
import { CaptainFace } from "@/components/captains/stream/CaptainFace.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { formatClockTime } from "@/lib/format.ts";
import { useLiveNow } from "@/lib/liveClock.ts";
import { elapsedSince, formatLiveElapsed } from "@/lib/livePresence.ts";
import { crossfade, spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { useOptionalWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  type AgentDirectory,
  clusterSentMessages,
  type Counterparty,
  handoffWords,
  type InboundAgentMessage,
  isLongMessage,
  resolveAgentCounterparty,
  resolveThreadSelf,
  type SentAgentMessage,
} from "./agentMessageModel.ts";
import { MarkdownView } from "./MarkdownView.tsx";
import { WorkerHoverCard } from "./WorkerHoverCard.tsx";
import { useWorkerLink } from "./workerLink.ts";

const EMPTY_AGENTS: ReadonlyArray<Agent> = [];
const EMPTY_THREADS: ReadonlyArray<Thread> = [];
const EMPTY_WORK: AgentDirectory["agentWork"] = {};
const EMPTY_LINKS: ReadonlyArray<DelegationLink> = [];

const REVEAL_ON_HOVER =
  "opacity-0 transition-opacity duration-(--dur-hover) group-hover/handoff:opacity-100 group-focus-within/handoff:opacity-100 [@media(hover:none)]:opacity-100";

function useAgentDirectory(): AgentDirectory {
  const agents = useOptionalWorkspaceSelector((s) => s.agents, EMPTY_AGENTS);
  const threads = useOptionalWorkspaceSelector((s) => s.threads, EMPTY_THREADS);
  const agentWork = useOptionalWorkspaceSelector((s) => s.agentWork, EMPTY_WORK);
  const delegationLinks = useOptionalWorkspaceSelector((s) => s.delegationLinks, EMPTY_LINKS);

  return { agents, threads, agentWork, delegationLinks };
}

/** Who this conversation belongs to: its bot, or the worker whose thread it is. */
function useSelf(
  threadId: string,
  directory: AgentDirectory,
): Pick<Counterparty, "name" | "look"> | undefined {
  const lead = use(LeadIdentityContext);
  const self = resolveThreadSelf(threadId, directory);
  if (self) return self;
  if (lead != null) return { name: lead.name, look: { kind: "bot", avatar: lead.avatar } };

  return undefined;
}

function HandoffFace({
  look,
  direction,
}: {
  readonly look: Counterparty["look"];
  readonly direction: "received" | "sent";
}) {
  return (
    <span className="relative mb-1.5 shrink-0">
      {look.kind === "captain" ? (
        <CaptainFace avatar={look.avatar} size="sidebar" />
      ) : look.kind === "unknown" ? (
        <span aria-hidden className="block size-7 rounded-full bg-fg-faint/20" />
      ) : (
        <WorkerFace look={look} size="chat" />
      )}
      <span
        aria-hidden="true"
        className="absolute -right-1.5 -bottom-1.5 grid size-3.5 place-items-center rounded-full bg-raised text-fg ring-2 ring-canvas"
      >
        <Icon
          icon={direction === "received" ? ArrowDownLeftIcon : ArrowUpRightIcon}
          className="size-2.5"
        />
      </span>
    </span>
  );
}

function LinkedName({ name, threadId }: { readonly name: string; readonly threadId: string }) {
  const link = useWorkerLink({ threadId });

  return (
    <WorkerHoverCard
      threadId={threadId}
      trigger={
        <a
          href={link.href}
          tabIndex={0}
          onClick={link.open}
          className="cursor-pointer rounded-chip outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
        >
          {name}
        </a>
      }
    />
  );
}

function PartyName({ party }: { readonly party: Counterparty }) {
  if (party.threadId === undefined) return party.name;

  return <LinkedName name={party.name} threadId={party.threadId} />;
}

function HandoffLabel({
  children,
  trailing,
  steer,
}: {
  readonly children: ReactNode;
  readonly trailing?: ReactNode;
  readonly steer: boolean;
}) {
  return (
    <div className="flex h-5 max-w-full min-w-0 items-center gap-2 pl-3.5 text-[0.78125rem] leading-5 text-fg-muted">
      <p data-steer={steer ? "" : undefined} className="min-w-0 truncate">
        {children}
      </p>
      {trailing}
    </div>
  );
}

function HandoffBubble({
  body,
  joinsAbove = false,
  joinsBelow = false,
}: {
  readonly body: string;
  readonly joinsAbove?: boolean;
  readonly joinsBelow?: boolean;
}) {
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const long = isLongMessage(body);

  return (
    <div
      data-user-bubble=""
      className={cn(
        "max-w-full min-w-0 rounded-[1.125rem] bg-bubble px-3.5 py-2 text-[0.9375rem] leading-[1.45] text-fg",
        joinsAbove && "rounded-tl-[0.3125rem]",
        joinsBelow && "rounded-bl-[0.3125rem]",
      )}
    >
      <div
        id={bodyId}
        className={cn(
          "break-words",
          long &&
            !open &&
            "max-h-[8lh] overflow-hidden [mask-image:linear-gradient(to_bottom,#000_60%,transparent)]",
        )}
      >
        <MarkdownView content={body} />
      </div>
      {long && (
        <button
          type="button"
          tabIndex={0}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
          className="mt-1 cursor-pointer rounded-chip text-label font-medium text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
        >
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

interface ReceivedAgentMessageProps {
  readonly message: InboundAgentMessage;
  readonly threadId: string;
  readonly startedAt: string;
  readonly entering?: boolean;
  readonly onRewind?: (() => void) | undefined;
}

export function ReceivedAgentMessage({
  message,
  threadId,
  startedAt,
  entering = false,
  onRewind,
}: ReceivedAgentMessageProps) {
  const reduced = useReducedMotion() === true;
  const directory = useAgentDirectory();
  const self = useSelf(threadId, directory);
  const sender = resolveAgentCounterparty(message.rawAuthor, directory, message.sender);
  const words = handoffWords(message.kind === "steer" ? "steer" : "message");
  const clock = formatClockTime(startedAt);

  return (
    <motion.div
      data-user-message=""
      data-agent-message="received"
      initial={entering ? { opacity: 0, x: reduced ? 0 : -10 } : false}
      animate={{ opacity: 1, x: 0 }}
      transition={reduced ? crossfade : spring.smooth}
      className="group/handoff mb-4 flex max-w-[86%] items-end gap-2"
    >
      <HandoffFace look={sender.look} direction="received" />
      <div className="flex min-w-0 flex-col items-start gap-1">
        <HandoffLabel
          steer={message.kind === "steer"}
          trailing={
            <span className={cn("flex shrink-0 items-center gap-1", REVEAL_ON_HOVER)}>
              {clock.length > 0 && (
                <time dateTime={startedAt} className="text-meta tabular-nums select-none">
                  {clock}
                </time>
              )}
              {onRewind !== undefined && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Rewind to before this message"
                  title="Rewind to before this message"
                  onClick={onRewind}
                  className="size-5"
                >
                  <Icon icon={RewindIcon} />
                </Button>
              )}
            </span>
          }
        >
          {self === undefined ? (
            <>
              {words.fromNobody} <PartyName party={sender} />
            </>
          ) : (
            <>
              <PartyName party={sender} /> {words.between} {self.name}
            </>
          )}
        </HandoffLabel>
        {message.body.trim().length > 0 && <HandoffBubble body={message.body} />}
      </div>
    </motion.div>
  );
}

function SendingClock({ since }: { readonly since: string }) {
  const now = useLiveNow(true);

  return <span className="tabular-nums">{formatLiveElapsed(elapsedSince(since, now))}</span>;
}

function Delivery({ message }: { readonly message: SentAgentMessage }) {
  if (message.status === "failed") return <span className="text-danger">Not delivered</span>;

  return (
    <span className="flex items-center gap-1.5">
      <Shimmer active>Sending</Shimmer>
      <SendingClock since={message.startedAt} />
    </span>
  );
}

function SentMessage({
  message,
  joinsAbove,
  joinsBelow,
}: {
  readonly message: SentAgentMessage;
  readonly joinsAbove: boolean;
  readonly joinsBelow: boolean;
}) {
  return (
    <div
      data-agent-message="sent"
      data-agent-message-status={message.status}
      title={formatClockTime(message.startedAt)}
      className="flex max-w-full min-w-0 flex-col items-start"
    >
      {message.body.length > 0 && (
        <HandoffBubble body={message.body} joinsAbove={joinsAbove} joinsBelow={joinsBelow} />
      )}
      <AnimatePresence initial={false}>
        {message.status !== "sent" && (
          <HeightReveal key="delivery" className="pl-3.5 text-label leading-6 text-fg-muted">
            <Delivery message={message} />
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}

export function SentAgentMessageList({
  messages,
  threadId,
  liveMount = false,
}: {
  readonly messages: ReadonlyArray<SentAgentMessage>;
  readonly threadId: string;
  readonly liveMount?: boolean;
}) {
  const directory = useAgentDirectory();
  const self = useSelf(threadId, directory);

  return (
    <ol aria-label="Messages sent to agents" className="my-1.5 flex flex-col gap-4">
      <AnimatePresence initial={false}>
        {clusterSentMessages(messages).map((cluster) => {
          const recipient = resolveAgentCounterparty(cluster.rawTarget, directory);
          const words = handoffWords(cluster.verb);
          return (
            <HeightReveal
              as="li"
              key={cluster.id}
              arrives={liveMount ? "reveal" : "in-place"}
              className="overflow-clip [overflow-clip-margin:0.5rem]"
            >
              <div className="flex max-w-[86%] items-end gap-2">
                <HandoffFace look={self?.look ?? { kind: "unknown" }} direction="sent" />
                <div className="flex min-w-0 flex-col items-start gap-1">
                  <HandoffLabel steer={cluster.verb === "steer"}>
                    {self === undefined ? words.toNobody : `${self.name} ${words.between}`}{" "}
                    <PartyName party={recipient} />
                  </HandoffLabel>
                  {cluster.messages.map((message, index) => (
                    <SentMessage
                      key={message.id}
                      message={message}
                      joinsAbove={index > 0}
                      joinsBelow={index < cluster.messages.length - 1}
                    />
                  ))}
                </div>
              </div>
            </HeightReveal>
          );
        })}
      </AnimatePresence>
    </ol>
  );
}
