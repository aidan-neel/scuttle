import { ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import type { Agent, AgentDelegation } from "@scuttle/contracts";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { useId, useState } from "react";
import { AvatarStack } from "@/components/thread/crew/AvatarStack.tsx";
import { LiveElapsed } from "@/components/thread/crew/PresenceLine.tsx";
import { delegationFace, workerName } from "@/components/thread/crew/useCrew.ts";
import { SubagentInlineLink } from "@/components/thread/SubagentInlineLink.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { formatElapsedSeconds } from "@/lib/format.ts";
import { heightReveal } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { InlineSwap } from "./InlineMotion.tsx";

const settledVerb = (status: AgentDelegation["status"]): string => {
  if (status === "failed") return "Failed";
  if (status === "canceled") return "Canceled";
  return "Done";
};

function settledLabel(delegation: AgentDelegation): string {
  const label = settledVerb(delegation.status);
  if (delegation.completedAt === undefined) return label;
  const worked = Date.parse(delegation.completedAt) - Date.parse(delegation.createdAt);
  return Number.isFinite(worked) && worked >= 0
    ? `${label} · ${formatElapsedSeconds(worked)}`
    : label;
}

function HandoffWorker({
  delegation,
  bot,
}: {
  readonly delegation: AgentDelegation;
  readonly bot: Agent | undefined;
}) {
  const face = delegationFace(delegation, bot);
  const present = useIsPresent();

  return (
    <motion.li
      data-leaving={present ? undefined : ""}
      inert={!present}
      {...heightReveal}
      className="flex min-w-0 items-center gap-2 overflow-y-clip pr-2 text-label"
    >
      <span className="flex h-8 shrink-0 items-center">
        <BotIdenticon avatar={face.avatar} seed={face.avatarSeed} size="sm" still ringed />
      </span>
      <SubagentInlineLink
        threadId={delegation.childThreadId}
        glyph="none"
        label={workerName(delegation, bot)}
      />
      <span className="min-w-0 flex-1 truncate text-fg-muted">{delegation.title}</span>
      <span className="shrink-0 text-meta text-fg-faint tabular-nums">
        {isDelegationActive(delegation) ? (
          <LiveElapsed since={delegation.createdAt} />
        ) : (
          settledLabel(delegation)
        )}
      </span>
    </motion.li>
  );
}

export function CrewHandoffLine({
  delegations,
}: {
  readonly delegations: ReadonlyArray<AgentDelegation>;
}) {
  const agents = useWorkspaceSelector((s) => s.agents);
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (delegations.length === 0) return null;

  const botFor = (delegation: AgentDelegation) =>
    agents.find((agent) => agent.primaryThreadId === delegation.childThreadId);
  const faces = delegations.map((delegation) => ({
    id: delegation.id,
    ...delegationFace(delegation, botFor(delegation)),
  }));
  const first = delegations[0];
  const target =
    delegations.length === 1 && first !== undefined
      ? workerName(first, botFor(first))
      : `${delegations.length} workers`;

  return (
    <div data-crew-handoff="" className="flex flex-col items-start pt-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
        className="-ml-1.5 flex h-7 max-w-full cursor-pointer items-center gap-2 rounded-chip px-1.5 text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
      >
        <AvatarStack faces={faces} />
        <span className="min-w-0 truncate">
          Handed off to{" "}
          <InlineSwap text={target} className="font-medium text-fg">
            {target}
          </InlineSwap>
        </span>
        <Icon
          icon={ChevronDownIcon}
          className={cn(
            "size-3.5 shrink-0 text-fg-muted transition-transform duration-(--dur-hover) motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="workers"
            id={listId}
            {...heightReveal}
            className="w-full overflow-hidden"
          >
            <ul aria-label="Workers" className="flex flex-col pt-1">
              <AnimatePresence initial={false}>
                {delegations.map((delegation) => (
                  <HandoffWorker
                    key={delegation.id}
                    delegation={delegation}
                    bot={botFor(delegation)}
                  />
                ))}
              </AnimatePresence>
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
