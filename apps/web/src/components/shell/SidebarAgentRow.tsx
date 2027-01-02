import { Pin as PinIcon } from "@mynaui/icons-react";
import type { Agent, CloudAgent, Thread } from "@scuttle/contracts";
import { type BotAvatar, botAvatarFor, resolveBotAvatar } from "@scuttle/shared/botAvatar";
import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import type { CaptainItem } from "@/components/captains/sidebar/sidebarModel.ts";
import { CaptainFace } from "@/components/captains/stream/CaptainFace.tsx";
import { CaptainListRow } from "@/components/captains/primitives/index.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";
import type { BotMood } from "@/lib/botMood.ts";
import { useAgentMood, useCelebratedMood } from "@/lib/useBotMood.ts";
import type { UnifiedAgentRow } from "@/lib/useFleetThreads.ts";
import { cn } from "@/lib/utils";
import { agentLocation } from "@/lib/workspaceScope.ts";
import { AgentRowMark, type HostInfo, hostInfoOf } from "./AgentRowContent.tsx";
import { AGENT_VIEW_SLOT } from "./agentViews.ts";
import { HostLabel } from "./ThreadRow.tsx";

/** Where the browser preview sits: left of the row's status, and of its automation link. */
export const sidebarViewOffset = ({ kind }: AgentActivityStatus, hasAutomation: boolean) => {
  if (kind === "needs-input") return hasAutomation ? "right-18" : "right-12";
  if (kind === "working") return hasAutomation ? "right-13" : "right-7";
  return hasAutomation ? "right-8" : "right-2";
};

/** A stored cloud agent keeps only whether it was waiting. */
export const cloudAgentStatus = ({
  needsAttention,
}: Pick<CloudAgent, "needsAttention">): AgentActivityStatus =>
  needsAttention ? { kind: "needs-input", needsYou: 1 } : { kind: "idle" };

type RowProps = { readonly captain?: CaptainItem | undefined } & Omit<
  ComponentProps<typeof CaptainListRow>,
  "name" | "glyph" | "meta" | "signals"
>;

interface SidebarAgentRowProps extends RowProps {
  readonly row: UnifiedAgentRow;
  readonly status: AgentActivityStatus;
  readonly thread: Thread | undefined;
  readonly showHost: boolean;
  readonly hasView: boolean;
}

/** An agent drawn as a Captain row. */
export function SidebarAgentRow({
  row,
  status,
  thread,
  showHost,
  hasView,
  ...props
}: SidebarAgentRowProps) {
  const shared = {
    ...props,
    agent: row.agent,
    status,
    hasView,
    host: hostInfoOf(row, showHost),
  };

  return row.kind === "live" ? (
    <LiveRow {...shared} agent={row.agent} thread={thread} />
  ) : (
    <RowLayout
      {...shared}
      avatar={resolveBotAvatar(row.agent.identiconStyle, row.agent.id)}
      mood="offline"
      status={cloudAgentStatus(row.agent)}
    />
  );
}

interface RowLayoutProps extends RowProps {
  readonly agent: Pick<UnifiedAgentRow["agent"], "id" | "name" | "pinned">;
  readonly avatar: BotAvatar;
  readonly mood: BotMood;
  readonly status: AgentActivityStatus;
  readonly host: HostInfo | null;
  readonly hasView: boolean;
}

function LiveRow({
  agent,
  thread,
  ...props
}: Omit<RowLayoutProps, "agent" | "avatar" | "mood"> & {
  readonly agent: Agent;
  readonly thread: Thread | undefined;
}) {
  const mood = useCelebratedMood(useAgentMood({ agent, status: props.status, thread }));
  return <RowLayout {...props} agent={agent} avatar={botAvatarFor(agent)} mood={mood} />;
}

function RowLayout({
  captain,
  agent,
  avatar,
  mood,
  status,
  host,
  hasView,
  className,
  ...props
}: RowLayoutProps) {
  const needsYou = Math.max(
    captain?.needsYou ?? 0,
    status.kind === "needs-input" ? status.needsYou : 0,
  );
  const working = status.kind === "working" || captain?.working === true;

  return (
    <CaptainListRow
      density="sidebar"
      name={captain?.name ?? agent.name}
      activity={
        needsYou
          ? "Waiting for input"
          : working
            ? (captain?.status ?? captain?.activity ?? "Working")
            : mood === "offline"
              ? "Offline"
              : status.kind === "error"
                ? "Error"
                : (captain?.status ?? "Idle")
      }
      glyph={
        captain && captain.avatar.kind !== "preset" ? (
          <CaptainFace avatar={captain.avatar} size="sidebar" />
        ) : (
          <BotIdenticon
            avatar={captain?.avatar.kind === "preset" ? captain.avatar : avatar}
            size="row"
            mood={mood}
            className="size-7"
          />
        )
      }
      meta={
        <span className="flex items-center gap-1.5">
          {agent.pinned && <Icon icon={PinIcon} label="Pinned" className="size-3" />}
          {host !== null && (
            <HostLabel name={host.name} offline={host.offline} maxWidthClass="max-w-[4.5rem]" />
          )}
          {needsYou === 0 && !working && <AgentRowMark mood={mood} status={status} />}
          {hasView && <span aria-hidden className={AGENT_VIEW_SLOT} />}
        </span>
      }
      signals={{ needsYou, working }}
      className={cn(mood === "offline" && "text-fg-muted", className)}
      render={<Link {...agentLocation(agent.id)} tabIndex={0} draggable={false} />}
      {...props}
    />
  );
}
