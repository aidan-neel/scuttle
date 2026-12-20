import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { XCircle as XCircleIcon, ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import type { Agent, AgentDelegation, ThreadLive } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { use, useId, useState } from "react";
import { liveOutputOf, OutputPeek } from "@/components/thread/crew/CrewWorkerRow.tsx";
import { delegationFace, workerName } from "@/components/thread/crew/useCrew.ts";
import { SubagentInlineLink } from "@/components/thread/SubagentInlineLink.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { ToolPhrase } from "@/components/ui/CodePill.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { isDelegationActive, queuedLabel } from "@/lib/agentStatus.ts";
import { type BotMood, liveMoodFor } from "@/lib/botMood.ts";
import { activityPresence } from "@/lib/livePresence.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";
import { SwapText } from "./InlineMotion.tsx";

const SETTLED_PHRASE: Partial<Record<AgentDelegation["status"], string>> = {
  completed: "Done",
  failed: "Failed",
  canceled: "Stopped",
  needs_review: "Needs review",
};

export type WorkerPhrase = { readonly text: string; readonly tone: "faint" | "input" | "danger" };

export const workerPhrase = (
  delegation: Pick<AgentDelegation, "status" | "queue">,
  live: ThreadLive | undefined,
  needsYou: boolean,
): WorkerPhrase => {
  if (delegation.status === "queued")
    return { text: queuedLabel(delegation.queue?.position), tone: "faint" };
  if (needsYou) return { text: "Needs your OK", tone: "input" };
  if (delegation.status === "waiting_parent")
    return { text: "Waiting for an answer", tone: "faint" };
  if (!isDelegationActive(delegation)) {
    const text = SETTLED_PHRASE[delegation.status] ?? "Done";
    return { text, tone: delegation.status === "failed" ? "danger" : "faint" };
  }
  if (live === undefined || live.activity.kind === "settled")
    return { text: "Working", tone: "faint" };
  return { text: activityPresence(live).phrase, tone: "faint" };
};

/** A 1px optical drop, because the line box's middle sits above the capitals' and x-height's. */
const FACE_ON_TEXT = "translate-y-px";

const PHRASE_TONE: Record<WorkerPhrase["tone"], string> = {
  faint: "text-fg-faint",
  input: "text-attention",
  danger: "text-danger/90",
};

const faceMood = (
  delegation: AgentDelegation,
  needsYou: boolean,
  live: ThreadLive | undefined,
): BotMood => {
  if (delegation.status === "queued") return "idle";
  if (needsYou || delegation.status === "waiting_parent") return "waiting";
  if (delegation.status === "failed") return "error";
  if (delegation.status === "completed") return "happy";
  if (delegation.status === "canceled") return "sleeping";
  if (!isDelegationActive(delegation)) return "idle";

  return liveMoodFor(live) ?? "working";
};

function CancelQueuedWorker({ delegation }: { readonly delegation: AgentDelegation }) {
  const { cancelThreadDelegation } = useWorkspaceActions();
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const cancel = async () => {
    setState("saving");
    if (!(await cancelThreadDelegation(delegation.id))) setState("failed");
  };
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={
        state === "failed"
          ? "Cancel failed. Retry"
          : `Cancel queued worker ${delegation.key ?? delegation.title}`
      }
      disabled={state === "saving"}
      onClick={() => void cancel()}
    >
      <Icon icon={XCircleIcon} className={state === "failed" ? "text-danger" : "text-fg-muted"} />
    </Button>
  );
}

function CrewRowWorker({
  delegation,
  bot,
  needsYou,
}: {
  readonly delegation: AgentDelegation;
  readonly bot: Agent | undefined;
  readonly needsYou: boolean;
}) {
  const [peeking, setPeeking] = useState(false);
  const peekId = useId();
  const live = useThreadLive(isDelegationActive(delegation) ? delegation.childThreadId : undefined);
  const output = liveOutputOf(live);
  const lead = use(LeadIdentityContext);
  const name = workerName(delegation, bot);
  const phrase = workerPhrase(delegation, live, needsYou);
  const open = peeking && output !== undefined;

  return (
    <HeightReveal as="li" className="flex flex-col">
      <div
        data-crew-worker={delegation.childThreadId}
        className="flex h-7.5 min-w-0 items-center gap-2.5 text-[0.8125rem] leading-[1.125rem]"
      >
        {lead && (
          <BotIdenticon
            avatar={delegationFace(delegation, bot).avatar}
            size="row"
            mood={faceMood(delegation, needsYou, live)}
            className={FACE_ON_TEXT}
          />
        )}
        <span className="flex w-15 shrink-0 min-w-0">
          <SubagentInlineLink
            threadId={delegation.childThreadId}
            label={<span className="block truncate">{name}</span>}
          />
        </span>
        <span className="min-w-0 flex-1 truncate text-fg-muted">{delegation.title}</span>
        <span
          data-worker-phrase={phrase.tone}
          className="grid min-w-0 max-w-[45%] grid-cols-[minmax(0,1fr)] justify-items-end"
        >
          <AnimatePresence initial={false}>
            <SwapText
              key={phrase.text}
              className={cn("max-w-full truncate", PHRASE_TONE[phrase.tone])}
            >
              <ToolPhrase phrase={phrase.text} pillClassName="text-fg-muted" />
            </SwapText>
          </AnimatePresence>
        </span>
        <span className="flex w-3 shrink-0 justify-center">
          {delegation.status === "queued" ? (
            <CancelQueuedWorker delegation={delegation} />
          ) : (
            output !== undefined && (
              <button
                type="button"
                tabIndex={0}
                aria-expanded={open}
                aria-controls={peekId}
                aria-label={open ? `Hide ${name}'s output` : `Show ${name}'s output`}
                onClick={() => setPeeking((value) => !value)}
                className="flex cursor-pointer rounded-chip text-fg-faint outline-none hover:text-fg-muted focus-visible:shadow-focus"
              >
                <Icon
                  icon={ChevronDownIcon}
                  className={cn(
                    "size-3 transition-transform duration-(--dur-hover) motion-reduce:transition-none",
                    open && "rotate-180",
                  )}
                />
              </button>
            )
          )}
        </span>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <HeightReveal key="peek" id={peekId} className="overflow-hidden">
            <OutputPeek output={output} quiet className={lead ? "mb-1.5 ml-7.5" : "mb-1.5"} />
          </HeightReveal>
        )}
      </AnimatePresence>
    </HeightReveal>
  );
}

export function CrewRowWorkers({
  id,
  delegations,
  botFor,
  needsYou,
}: {
  readonly id: string;
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly botFor: (delegation: AgentDelegation) => Agent | undefined;
  readonly needsYou: ReadonlySet<string>;
}) {
  return (
    <ul id={id} aria-label="Workers" className="flex flex-col pt-0.5">
      <AnimatePresence initial={false}>
        {delegations.map((delegation) => (
          <CrewRowWorker
            key={delegation.id}
            delegation={delegation}
            bot={botFor(delegation)}
            needsYou={needsYou.has(delegation.id)}
          />
        ))}
      </AnimatePresence>
    </ul>
  );
}
