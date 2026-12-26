import { type Agent, isLiveActive } from "@scuttle/contracts";
import { LiveElapsed } from "@/components/thread/crew/PresenceLine.tsx";
import { activityPresence, workersNeedYouPhrase } from "@/lib/livePresence.ts";
import { queuedLabel } from "@/lib/agentStatus.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";
import { markdownToPlainText } from "./agentSubtitleText.ts";

export const ORCHESTRATOR_SCOPE = "All projects & machines";

export const agentSubtitle = (agent: Agent) =>
  markdownToPlainText(agent.lastSummary ?? "") ||
  agent.purpose.trim() ||
  (agent.kind === "orchestrator" ? ORCHESTRATOR_SCOPE : agent.projectName);

interface AgentLiveSubtitleProps {
  readonly agent: Agent;
  readonly workersNeedingYou: ReadonlyArray<string>;
  readonly offline?: boolean | undefined;
}

export function AgentLiveSubtitle({ agent, workersNeedingYou, offline }: AgentLiveSubtitleProps) {
  const queue = useWorkspaceSelector((s) =>
    s.delegationLinks
      .filter((d) => d.parentThreadId === agent.primaryThreadId && d.status === "queued")
      .sort((a, b) => (a.queue?.position ?? 0) - (b.queue?.position ?? 0))
      .map((d) => queuedLabel(d.queue?.position))
      .join(", "),
  );
  const live = useThreadLive(agent.primaryThreadId);
  if (offline === true) {
    return <span className="min-w-0 flex-1 truncate text-fg-faint">{agentSubtitle(agent)}</span>;
  }

  const presence = isLiveActive(live) ? activityPresence(live) : null;

  if (presence?.tone !== "input" && workersNeedingYou.length > 0) {
    return (
      <span data-live-subtitle="" className="min-w-0 flex-1 truncate text-attention">
        {workersNeedYouPhrase(workersNeedingYou)}
      </span>
    );
  }

  if (presence !== null && live !== undefined) {
    const elapsedSince = presence.tone === "input" ? presence.since : live.roundStartedAt;
    return (
      <>
        <span
          data-live-subtitle=""
          className={cn(
            "min-w-0 flex-1 truncate",
            presence.tone === "input" ? "text-attention" : "text-fg-secondary",
          )}
        >
          {presence.phrase}
        </span>
        {elapsedSince !== null && (
          <LiveElapsed since={elapsedSince} className="shrink-0 text-meta text-fg-muted" />
        )}
      </>
    );
  }

  return (
    <span
      className={cn(
        "min-w-0 flex-1 truncate",
        agent.needsAttention ? "text-attention" : "text-fg-muted",
      )}
    >
      {queue || agentSubtitle(agent)}
    </span>
  );
}
