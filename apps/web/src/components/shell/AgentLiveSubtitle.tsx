import { type Agent, isLiveActive, type ThreadLive } from "@scuttle/contracts";
import { approvalPhrase } from "@scuttle/shared/livePhrase";
import { LiveElapsed } from "@/components/thread/crew/PresenceLine.tsx";
import { activityPresence, type Presence, workersNeedYouPhrase } from "@/lib/livePresence.ts";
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

const waitsOnWorkers = (presence: Presence | null, workersNeedingYou: ReadonlyArray<string>) =>
  presence?.tone !== "input" && workersNeedingYou.length > 0;

function RowClock({
  live,
  presence,
  short = false,
}: {
  readonly live: ThreadLive;
  readonly presence: Presence;
  readonly short?: boolean;
}) {
  const since = presence.tone === "input" ? presence.since : live.roundStartedAt;
  if (since === null) return null;

  return <LiveElapsed since={since} short={short} className="shrink-0 text-meta text-fg-muted" />;
}

/** The subtitle's clock on its own, short enough for the narrow column beside a live view. */
export function AgentRowClock({
  agent,
  workersNeedingYou,
}: {
  readonly agent: Agent;
  readonly workersNeedingYou: ReadonlyArray<string>;
}) {
  const live = useThreadLive(agent.primaryThreadId);
  if (!isLiveActive(live)) return null;
  const presence = activityPresence(live);

  return waitsOnWorkers(presence, workersNeedingYou) ? null : (
    <RowClock live={live} presence={presence} short />
  );
}

interface AgentLiveSubtitleProps {
  readonly agent: Agent;
  readonly workersNeedingYou: ReadonlyArray<string>;
  readonly offline?: boolean | undefined;
  readonly clock?: boolean;
}

export function AgentLiveSubtitle({
  agent,
  workersNeedingYou,
  offline,
  clock = true,
}: AgentLiveSubtitleProps) {
  const queue = useWorkspaceSelector((s) =>
    s.delegationLinks
      .filter((d) => d.parentThreadId === agent.primaryThreadId && d.status === "queued")
      .sort((a, b) => (a.queue?.position ?? 0) - (b.queue?.position ?? 0))
      .map((d) => queuedLabel(d.queue?.position))
      .join(", "),
  );
  const live = useThreadLive(agent.primaryThreadId);
  const questionOpen = useWorkspaceSelector((s) =>
    s.threads.some((t) => t.id === agent.primaryThreadId && t.status.kind === "needs-input"),
  );
  if (offline === true) {
    return <span className="min-w-0 flex-1 truncate text-fg-faint">{agentSubtitle(agent)}</span>;
  }

  const presence = isLiveActive(live) ? activityPresence(live) : null;

  if (waitsOnWorkers(presence, workersNeedingYou)) {
    return (
      <span data-live-subtitle="" className="min-w-0 flex-1 truncate text-attention">
        {workersNeedYouPhrase(workersNeedingYou)}
      </span>
    );
  }

  if (presence !== null && live !== undefined) {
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
        {clock && <RowClock live={live} presence={presence} />}
      </>
    );
  }

  if (questionOpen) {
    return (
      <span className="min-w-0 flex-1 truncate text-attention">
        {approvalPhrase("question", "")}
      </span>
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
