import { type Agent, isLiveActive } from "@scuttle/contracts";
import { markdownToPlainText } from "@scuttle/shared/markdownPlainText";
import { LiveElapsed } from "@/components/thread/crew/PresenceLine.tsx";
import { activityPresence, workersNeedYouPhrase } from "@/lib/livePresence.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";

export const agentSubtitle = (agent: Agent) =>
  markdownToPlainText(agent.lastSummary ?? "") || agent.purpose.trim() || agent.projectName;

interface AgentLiveSubtitleProps {
  readonly agent: Agent;
  readonly workersNeedingYou: ReadonlyArray<string>;
}

export function AgentLiveSubtitle({ agent, workersNeedingYou }: AgentLiveSubtitleProps) {
  const live = useThreadLive(agent.primaryThreadId);
  const presence = isLiveActive(live) ? activityPresence(live) : null;

  if (presence?.tone !== "input" && workersNeedingYou.length > 0) {
    return (
      <span data-live-subtitle="" className="min-w-0 flex-1 truncate text-input">
        {workersNeedYouPhrase(workersNeedingYou)}
      </span>
    );
  }

  if (presence !== null) {
    return (
      <>
        <span
          data-live-subtitle=""
          className={cn(
            "min-w-0 flex-1 truncate",
            presence.tone === "input" ? "text-input" : "text-fg-secondary",
          )}
        >
          {presence.phrase}
        </span>
        {presence.since !== null && (
          <LiveElapsed since={presence.since} className="shrink-0 text-meta text-fg-muted" />
        )}
      </>
    );
  }

  return (
    <span
      className={cn(
        "min-w-0 flex-1 truncate",
        agent.needsAttention ? "text-input" : "text-fg-muted",
      )}
    >
      {agentSubtitle(agent)}
    </span>
  );
}
