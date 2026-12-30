import {
  CheckCircle as CheckCircleIcon,
  CloudOff as CloudOffIcon,
  DangerCircle as DangerCircleIcon,
  Minimize as MinimizeIcon,
  Pin as PinIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { Agent, Thread } from "@scuttle/contracts";
import { botAvatarFor, resolveBotAvatar } from "@scuttle/shared/botAvatar";
import type { ReactNode } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  type AgentActivityStatus,
  formatAgentNeedsYouLabel,
  formatAgentWorkingLabel,
} from "@/lib/agentStatus.ts";
import { type BotMood } from "@/lib/botMood.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { useAgentMood, useCelebratedMood } from "@/lib/useBotMood.ts";
import type { UnifiedAgentRow } from "@/lib/useFleetThreads.ts";
import { cn } from "@/lib/utils";
import { AgentLiveSubtitle, AgentRowClock, ORCHESTRATOR_SCOPE } from "./AgentLiveSubtitle.tsx";
import { AGENT_VIEW_SLOT } from "./agentViews.ts";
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

function AgentRowMark({
  mood,
  status,
}: {
  readonly mood: BotMood;
  readonly status: AgentActivityStatus;
}) {
  switch (mood) {
    case "thinking":
    case "working":
    case "streaming":
    case "compacting": {
      const label =
        mood === "compacting" ? "Compacting" : formatAgentWorkingLabel(activeDelegations(status));
      return (
        <span
          data-row-status="busy"
          className="grid size-4 shrink-0 place-items-center text-fg-muted"
        >
          <DotSpinner
            variant={mood === "thinking" ? "thinking" : "working"}
            label={label}
            className="size-3.5"
          />
        </span>
      );
    }
    case "waiting":
      return (
        <span
          data-row-status="attention"
          className="grid size-4 shrink-0 place-items-center"
          title={formatAgentNeedsYouLabel(needsYouCount(status))}
        >
          <span
            role="img"
            aria-label={formatAgentNeedsYouLabel(needsYouCount(status))}
            className="size-1.5 rotate-45 rounded-[1px] bg-attention"
          />
        </span>
      );
    case "error":
      return (
        <span
          data-row-status="danger"
          className="grid size-4 shrink-0 place-items-center"
          title="Error"
        >
          <span role="img" aria-label="Error" className="size-1.5 rounded-full bg-danger" />
        </span>
      );
    case "happy":
      return (
        <span
          data-row-status="done"
          className="grid size-4 shrink-0 place-items-center"
          title="Done"
        >
          <span role="img" aria-label="Done" className="size-1.5 rounded-full bg-input" />
        </span>
      );
    case "offline":
      return (
        <span
          data-row-status="offline"
          className="grid size-4 shrink-0 place-items-center text-fg-faint"
        >
          <Icon icon={CloudOffIcon} label="Offline" className="size-3.5" />
        </span>
      );
    case "idle":
    case "sleeping":
      return null;
  }
}

interface AgentRowLayoutProps {
  readonly avatar: ReturnType<typeof resolveBotAvatar>;
  readonly mood: BotMood;
  readonly name: string;
  readonly pinned: boolean;
  readonly status: AgentActivityStatus;
  readonly subtitle: ReactNode;
  readonly host: HostInfo | null;
  /** Set when the row leaves room for a live view, which moves the clock to its own column. */
  readonly besideView?: { readonly clock: ReactNode } | undefined;
}

function AgentRowLayout({
  avatar,
  mood,
  name,
  pinned,
  status,
  subtitle,
  host,
  besideView,
}: AgentRowLayoutProps) {
  const mark = <AgentRowMark mood={mood} status={status} />;

  return (
    <>
      <span className="relative inline-flex shrink-0">
        <BotIdenticon avatar={avatar} size="md" mood={mood} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-1.5">
          <span className="flex min-w-0 flex-1 items-center gap-1">
            <span
              className={cn(
                "truncate text-[0.84375rem] leading-snug font-medium",
                mood === "offline" ? "text-fg-secondary" : "text-fg",
              )}
            >
              {name}
            </span>
            {pinned && (
              <Icon icon={PinIcon} label="Pinned" className="size-3 shrink-0 text-fg-faint" />
            )}
          </span>
          {besideView === undefined && mark}
        </span>
        <span className="flex items-center gap-1.5 text-[0.75rem] leading-snug text-fg-muted">
          {subtitle}
          {host !== null && (
            <HostLabel name={host.name} offline={host.offline} maxWidthClass="max-w-[5.5rem]" />
          )}
        </span>
      </span>
      {besideView !== undefined && (
        <span className="flex shrink-0 gap-0.5">
          <span aria-hidden className={AGENT_VIEW_SLOT} />
          <span className="flex w-6.5 flex-col items-end justify-between whitespace-nowrap">
            {mark}
            {besideView.clock}
          </span>
        </span>
      )}
    </>
  );
}

interface AgentRowContentProps {
  readonly row: UnifiedAgentRow;
  readonly status: AgentActivityStatus;
  readonly thread: Thread | undefined;
  readonly workersNeedingYou: ReadonlyArray<string>;
  readonly showHost: boolean;
  readonly hasView: boolean;
}

export function AgentRowContent({
  row,
  status,
  thread,
  workersNeedingYou,
  showHost,
  hasView,
}: AgentRowContentProps) {
  if (row.kind === "cloud") return <CloudAgentRowContent row={row} showHost={showHost} />;

  return (
    <LiveAgentRowContent
      agent={row.agent}
      status={status}
      thread={thread}
      workersNeedingYou={workersNeedingYou}
      host={hostInfoOf(row, showHost)}
      hasView={hasView}
    />
  );
}

function LiveAgentRowContent({
  agent,
  status,
  thread,
  workersNeedingYou,
  host,
  hasView,
}: {
  readonly agent: Agent;
  readonly status: AgentActivityStatus;
  readonly thread: Thread | undefined;
  readonly workersNeedingYou: ReadonlyArray<string>;
  readonly host: HostInfo | null;
  readonly hasView: boolean;
}) {
  const mood = useCelebratedMood(useAgentMood({ agent, status, thread }));

  return (
    <AgentRowLayout
      avatar={botAvatarFor(agent)}
      mood={mood}
      name={agent.name}
      pinned={agent.pinned}
      status={status}
      host={host}
      subtitle={
        <AgentLiveSubtitle
          agent={agent}
          workersNeedingYou={workersNeedingYou}
          offline={mood === "offline"}
          clock={!hasView}
        />
      }
      besideView={
        hasView
          ? { clock: <AgentRowClock agent={agent} workersNeedingYou={workersNeedingYou} /> }
          : undefined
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
  const subtitle =
    row.agent.purpose.trim() || (row.agent.isDefault ? ORCHESTRATOR_SCOPE : row.agent.projectName);
  const status: AgentActivityStatus = { kind: "idle" };

  return (
    <AgentRowLayout
      avatar={resolveBotAvatar(row.agent.identiconStyle, row.agent.id)}
      mood="offline"
      name={row.agent.name}
      pinned={row.agent.pinned}
      status={status}
      host={hostInfoOf(row, showHost)}
      subtitle={<span className="min-w-0 flex-1 truncate text-fg-faint">{subtitle}</span>}
    />
  );
}
