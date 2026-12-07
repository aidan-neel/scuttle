import {
  CheckCircle as CheckCircleIcon,
  CloudOff as CloudOffIcon,
  DangerCircle as DangerCircleIcon,
  Minimize as MinimizeIcon,
  Pin as PinIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { Agent, Thread } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotCueDot } from "@/components/ui/BotCueDot.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  type AgentActivityStatus,
  formatAgentNeedsYouLabel,
  formatAgentWorkingLabel,
} from "@/lib/agentStatus.ts";
import { type BotMood, botCueFor } from "@/lib/botMood.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { useAgentMood, useCelebratedMood } from "@/lib/useBotMood.ts";
import { cn } from "@/lib/utils";
import { AgentLiveSubtitle } from "./AgentLiveSubtitle.tsx";

const STATUS_ROW = "flex h-5 shrink-0 items-center gap-1 text-label font-medium";
const STATUS_ICON = "size-[0.9375rem]";

const needsYouCount = (status: AgentActivityStatus) =>
  status.kind === "needs-input" ? status.needsYou : 1;

const activeDelegations = (status: AgentActivityStatus) =>
  status.kind === "working" ? status.activeDelegations : 0;

export function AgentRowStatus({
  mood,
  status,
  updatedAt,
}: {
  readonly mood: BotMood;
  readonly status: AgentActivityStatus;
  readonly updatedAt: string;
}) {
  switch (mood) {
    case "thinking":
    case "working":
    case "streaming": {
      const label = formatAgentWorkingLabel(activeDelegations(status));
      return (
        <span data-row-status="busy" className={cn(STATUS_ROW, "gap-1.5 text-input")}>
          <DotSpinner
            variant={mood === "thinking" ? "thinking" : "working"}
            label={label}
            className={STATUS_ICON}
          />
          {label}
        </span>
      );
    }
    case "compacting":
      return (
        <span data-row-status="compacting" className={cn(STATUS_ROW, "text-fg-secondary")}>
          <Icon icon={MinimizeIcon} className={STATUS_ICON} />
          Compacting
        </span>
      );
    case "waiting":
      return (
        <span data-row-status="attention" className={cn(STATUS_ROW, "text-attention")}>
          <Icon icon={QuestionCircleIcon} className={STATUS_ICON} />
          {formatAgentNeedsYouLabel(needsYouCount(status))}
        </span>
      );
    case "error":
      return (
        <span data-row-status="danger" className={cn(STATUS_ROW, "text-danger")}>
          <Icon icon={DangerCircleIcon} className={STATUS_ICON} />
          Error
        </span>
      );
    case "happy":
      return (
        <span data-row-status="done" className={cn(STATUS_ROW, "text-success")}>
          <Icon
            icon={CheckCircleIcon}
            className={cn(STATUS_ICON, "animate-check-pop motion-reduce:animate-none")}
          />
          Done
        </span>
      );
    case "offline":
      return (
        <span data-row-status="offline" className={cn(STATUS_ROW, "text-fg-muted")}>
          <Icon icon={CloudOffIcon} className={STATUS_ICON} />
          Offline
        </span>
      );
    case "idle":
    case "sleeping":
      return (
        <span className="flex h-5 shrink-0 items-center text-meta text-fg-muted tabular-nums">
          {formatRelativeAge(updatedAt)}
        </span>
      );
  }
}

interface AgentRowContentProps {
  readonly agent: Agent;
  readonly status: AgentActivityStatus;
  readonly thread: Thread | undefined;
  readonly workersNeedingYou: ReadonlyArray<string>;
}

export function AgentRowContent({
  agent,
  status,
  thread,
  workersNeedingYou,
}: AgentRowContentProps) {
  const mood = useCelebratedMood(useAgentMood({ agent, status, thread }));
  const cue = botCueFor(mood);

  return (
    <>
      <span className="relative inline-flex shrink-0">
        <BotIdenticon avatar={botAvatarFor(agent)} size="lg" mood={mood} seed={agent.id} />
        {cue !== null && <BotCueDot key={cue} cue={cue} size="lg" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-body font-semibold",
              mood === "offline" ? "text-fg-secondary" : "text-fg",
            )}
          >
            {agent.name}
          </span>
          <AgentRowStatus mood={mood} status={status} updatedAt={agent.updatedAt} />
        </span>
        <span className="flex items-center gap-1.5 text-label">
          <AgentLiveSubtitle
            agent={agent}
            workersNeedingYou={workersNeedingYou}
            offline={mood === "offline"}
          />
          {agent.pinned && (
            <Icon
              icon={PinIcon}
              label="Pinned"
              className="size-[0.8125rem] shrink-0 text-fg-muted"
            />
          )}
        </span>
      </span>
    </>
  );
}
