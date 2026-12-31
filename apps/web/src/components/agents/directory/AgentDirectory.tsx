import type { DelegationLink, Thread } from "@scuttle/contracts";
import { botAvatarFor, resolveBotAvatar } from "@scuttle/shared/botAvatar";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  isOpenWorker,
  STATUS_TONE,
  workerRing,
  workerStatus,
} from "@/components/agents/crewStatus.ts";
import { useWorkerLink } from "@/components/thread/workerLink.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { type RingStatus, StatusRing } from "@/components/ui/StatusRing.tsx";
import {
  type AgentActivityStatus,
  countWorkingWorkers,
  findWorkersNeedingYou,
  resolveAgentActivityStatus,
} from "@/lib/agentStatus.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import type { UnifiedAgentRow } from "@/lib/useFleetThreads.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector, WorkspaceBoundary } from "@/lib/workspace.tsx";
import { agentLocation, threadDestination } from "@/lib/workspaceScope.ts";

const ROW =
  "flex h-10 min-w-0 items-center gap-3 rounded-row px-3 outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 focus-visible:shadow-focus";

const CREW_SHOWN = 6;

const ACTIVITY: Record<
  Exclude<AgentActivityStatus["kind"], "idle">,
  { readonly ring: RingStatus; readonly text: string; readonly tone: string }
> = {
  working: { ring: "working", text: "Working", tone: "text-fg-secondary" },
  "needs-input": { ring: "needs-input", text: "Needs you", tone: "text-attention" },
  error: { ring: "failed", text: "Failed", tone: "text-danger" },
};

function Activity({
  status,
  updatedAt,
}: {
  readonly status: AgentActivityStatus;
  readonly updatedAt: string;
}) {
  if (status.kind === "idle") {
    return (
      <span className="shrink-0 text-label text-fg-faint tabular-nums">
        {formatRelativeAge(updatedAt)}
      </span>
    );
  }
  const { ring, text, tone } = ACTIVITY[status.kind];

  return (
    <span className={cn("flex shrink-0 items-center gap-1.5 text-label", tone)}>
      <StatusRing status={ring} label="" />
      {text}
    </span>
  );
}

function AgentLine({
  agentId,
  face,
  name,
  orchestrator,
  place,
  children,
}: {
  readonly agentId: string;
  readonly face: ReactNode;
  readonly name: string;
  readonly orchestrator: boolean;
  readonly place: string;
  readonly children: ReactNode;
}) {
  return (
    <Link {...agentLocation(agentId)} tabIndex={0} data-directory-agent={agentId} className={ROW}>
      {face}
      <span className="truncate text-body font-medium text-fg">{name}</span>
      {orchestrator && (
        <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-secondary">
          Orchestrator
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-label text-fg-muted">{place}</span>
      {children}
    </Link>
  );
}

function CrewLine({
  link,
  child,
}: {
  readonly link: DelegationLink;
  readonly child: Thread | undefined;
}) {
  const worker = useWorkerLink({ threadId: link.childThreadId, remote: link.remote });
  const needsYou = child?.status.kind === "needs-input";
  const status = workerStatus(link, undefined);

  return (
    <li>
      <a
        href={worker.href}
        onClick={worker.open}
        tabIndex={0}
        className="flex h-8 min-w-0 items-center gap-2.5 rounded-row pr-3 pl-11 text-label outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 focus-visible:shadow-focus"
      >
        <StatusRing status={workerRing(link, needsYou)} label="" />
        <span className="min-w-0 flex-1 truncate text-fg-secondary">{link.title}</span>
        <span className={cn("shrink-0", needsYou ? "text-attention" : STATUS_TONE[status.tone])}>
          {needsYou ? "Needs you" : status.text}
        </span>
      </a>
    </li>
  );
}

type LiveRow = Extract<UnifiedAgentRow, { readonly kind: "live" }>;

function LiveAgent({ row }: { readonly row: LiveRow }) {
  const { agent } = row;
  const threads = useWorkspaceSelector((s) => s.threads);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const status = resolveAgentActivityStatus(
    byId.get(agent.primaryThreadId),
    countWorkingWorkers(agent, links, byId),
    findWorkersNeedingYou(agent, links, byId).length,
  );
  const crew = links.filter(
    (link) => link.parentThreadId === agent.primaryThreadId && isOpenWorker(link),
  );
  const place = agent.kind === "orchestrator" ? "" : agent.projectName;

  return (
    <li>
      <AgentLine
        agentId={agent.id}
        face={<BotIdenticon avatar={botAvatarFor(agent)} size="md" />}
        name={agent.name}
        orchestrator={agent.kind === "orchestrator"}
        place={[place, row.hostName].filter(Boolean).join(", ")}
      >
        <Activity status={status} updatedAt={agent.updatedAt} />
      </AgentLine>
      {crew.length > 0 && (
        <ul aria-label={`${agent.name} crew`} className="mb-1.5">
          {crew.slice(0, CREW_SHOWN).map((link) => (
            <CrewLine key={link.delegationId} link={link} child={byId.get(link.childThreadId)} />
          ))}
          {crew.length > CREW_SHOWN && (
            <li className="flex h-8 items-center pl-11 text-label text-fg-muted">
              {crew.length - CREW_SHOWN} more
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

export function AgentDirectoryRow({ row }: { readonly row: UnifiedAgentRow }) {
  if (row.kind === "cloud") {
    const { agent } = row;
    return (
      <li>
        <AgentLine
          agentId={agent.id}
          face={
            <BotIdenticon
              avatar={resolveBotAvatar(agent.identiconStyle, agent.id)}
              size="md"
              mood="offline"
            />
          }
          name={agent.name}
          orchestrator={agent.isDefault === true}
          place={[agent.isDefault ? "" : agent.projectName, row.hostName]
            .filter(Boolean)
            .join(", ")}
        >
          <span className="shrink-0 text-label text-fg-faint">Offline</span>
        </AgentLine>
      </li>
    );
  }

  return row.location === "remote" ? (
    <WorkspaceBoundary controller={row.controller}>
      <LiveAgent row={row} />
    </WorkspaceBoundary>
  ) : (
    <LiveAgent row={row} />
  );
}

export function ThreadDirectoryRow({ thread }: { readonly thread: Thread }) {
  const status = resolveAgentActivityStatus(thread);

  return (
    <li>
      <Link
        {...threadDestination(thread)}
        tabIndex={0}
        data-directory-thread={thread.id}
        className={ROW}
      >
        <span className="truncate text-body text-fg">{thread.title}</span>
        <span className="min-w-0 flex-1 truncate text-label text-fg-muted">
          {thread.projectName}
        </span>
        <Activity status={status} updatedAt={thread.updatedAt} />
      </Link>
    </li>
  );
}
