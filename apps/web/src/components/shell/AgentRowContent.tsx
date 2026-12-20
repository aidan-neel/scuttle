import {
  CheckCircle as CheckCircleIcon,
  ClockCircle,
  CloudOff as CloudOffIcon,
  DangerCircle as DangerCircleIcon,
  Minimize as MinimizeIcon,
  Pin as PinIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { Agent, Thread } from "@scuttle/contracts";
import { botAvatarFor, resolveBotAvatar } from "@scuttle/shared/botAvatar";
import type { ReactNode } from "react";
import { useAutomations } from "@/components/agents/automations/useAutomations.ts";
import { BotCueDot } from "@/components/ui/BotCueDot.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  type AgentActivityStatus,
  formatAgentNeedsYouLabel,
  formatAgentWorkingLabel,
} from "@/lib/agentStatus.ts";
import { type BotMood, type BotCue, botCueFor } from "@/lib/botMood.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { useAgentMood, useCelebratedMood } from "@/lib/useBotMood.ts";
import type { UnifiedAgentRow } from "@/lib/useFleetThreads.ts";
import { cn } from "@/lib/utils";
import { AgentLiveSubtitle } from "./AgentLiveSubtitle.tsx";
import { HostLabel } from "./ThreadRow.tsx";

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

interface HostInfo {
  readonly name: string;
  readonly offline: boolean;
}

const hostInfoOf = (row: UnifiedAgentRow, showHost: boolean): HostInfo | null => {
  if (!showHost) return null;
  const local = row.kind === "live" ? row.location === "local" : row.environment === null;
  if (local || row.hostName === null) return null;

  return {
    name: row.hostName,
    offline: row.kind === "live" ? !row.online : row.hostState === "offline",
  };
};

interface AgentRowLayoutProps {
  readonly scheduled?: boolean;
  readonly avatar: ReturnType<typeof resolveBotAvatar>;
  readonly mood: BotMood;
  readonly cue: BotCue | null;
  readonly name: string;
  readonly pinned: boolean;
  readonly status: AgentActivityStatus;
  readonly updatedAt: string;
  readonly subtitle: ReactNode;
  readonly host: HostInfo | null;
}

function AgentRowLayout({
  scheduled,
  avatar,
  mood,
  cue,
  name,
  pinned,
  status,
  updatedAt,
  subtitle,
  host,
}: AgentRowLayoutProps) {
  return (
    <>
      <span className="relative inline-flex shrink-0">
        <BotIdenticon avatar={avatar} size="lg" mood={mood} />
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
            {name}
          </span>
          {scheduled && (
            <Icon icon={ClockCircle} label="Has automation" className="size-4 text-fg-muted" />
          )}
          <AgentRowStatus mood={mood} status={status} updatedAt={updatedAt} />
        </span>
        <span className="flex items-center gap-1.5 text-label">
          {subtitle}
          {host !== null && (
            <HostLabel name={host.name} offline={host.offline} maxWidthClass="max-w-[6rem]" />
          )}
          {pinned && (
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

interface AgentRowContentProps {
  readonly row: UnifiedAgentRow;
  readonly status: AgentActivityStatus;
  readonly thread: Thread | undefined;
  readonly workersNeedingYou: ReadonlyArray<string>;
  readonly showHost: boolean;
}

export function AgentRowContent({
  row,
  status,
  thread,
  workersNeedingYou,
  showHost,
}: AgentRowContentProps) {
  const { state } = useAutomations(row.kind === "live" ? row.controller?.target : undefined);
  if (row.kind === "cloud") return <CloudAgentRowContent row={row} showHost={showHost} />;

  return (
    <LiveAgentRowContent
      scheduled={
        state.kind === "loaded" && state.tasks.some((t) => t.automation?.agentId === row.agent.id)
      }
      agent={row.agent}
      status={status}
      thread={thread}
      workersNeedingYou={workersNeedingYou}
      host={hostInfoOf(row, showHost)}
    />
  );
}

function LiveAgentRowContent({
  scheduled,
  agent,
  status,
  thread,
  workersNeedingYou,
  host,
}: {
  readonly scheduled: boolean;
  readonly agent: Agent;
  readonly status: AgentActivityStatus;
  readonly thread: Thread | undefined;
  readonly workersNeedingYou: ReadonlyArray<string>;
  readonly host: HostInfo | null;
}) {
  const mood = useCelebratedMood(useAgentMood({ agent, status, thread }));

  return (
    <AgentRowLayout
      scheduled={scheduled}
      avatar={botAvatarFor(agent)}
      mood={mood}
      cue={botCueFor(mood)}
      name={agent.name}
      pinned={agent.pinned}
      status={status}
      updatedAt={agent.updatedAt}
      host={host}
      subtitle={
        <AgentLiveSubtitle
          agent={agent}
          workersNeedingYou={workersNeedingYou}
          offline={mood === "offline"}
        />
      }
    />
  );
}

function CloudAgentRowContent({
  row,
  showHost,
}: {
  readonly row: Extract<UnifiedAgentRow, { readonly kind: "cloud" }>;
  readonly showHost: boolean;
}) {
  const subtitle = row.agent.purpose.trim() || row.agent.projectName;
  const status: AgentActivityStatus = { kind: "idle" };

  return (
    <AgentRowLayout
      avatar={resolveBotAvatar(row.agent.identiconStyle, row.agent.id)}
      mood="offline"
      cue={botCueFor("offline")}
      name={row.agent.name}
      pinned={row.agent.pinned}
      status={status}
      updatedAt={row.agent.updatedAt}
      host={hostInfoOf(row, showHost)}
      subtitle={<span className="min-w-0 flex-1 truncate text-fg-faint">{subtitle}</span>}
    />
  );
}
