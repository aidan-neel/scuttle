import type { CloudAgent, CloudThread } from "@scuttle/contracts";
import { botAvatarFor, resolveBotAvatar } from "@scuttle/shared/botAvatar";
import { Link } from "@tanstack/react-router";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { isReachable, useFleet } from "@/lib/fleet.tsx";
import type { useFleetAgents } from "@/lib/useFleetThreads.ts";
import { threadLocation } from "@/lib/workspaceScope.ts";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";

export function useCloudHost(record: CloudAgent | CloudThread) {
  const { machines, selfId } = useFleet();
  const machine = machines.find((entry) => entry.environment.id === record.environmentId);
  const local = record.environmentId === null || record.environmentId === selfId;

  return {
    name: local
      ? "This machine"
      : (machine?.environment.name ?? record.environmentName ?? "Unknown machine"),
    online: local || (!!machine && isReachable(machine)),
  };
}

function MachinePill({ name, online }: { name: string; online: boolean }) {
  const status = online ? "Online" : "Offline";

  return (
    <span
      title={`${name} · ${status}`}
      className="inline-flex h-5 max-w-24 items-center gap-1.5 rounded-chip bg-fg/5 px-1.5 text-meta text-fg-muted"
    >
      <EnvironmentStatusDot status={online ? "online" : "offline"} />
      <span className="truncate">{name}</span>
      <span className="sr-only"> · {status}</span>
    </span>
  );
}

const rowClass =
  "flex items-center gap-2 rounded-row px-2 outline-none hover:bg-(--wash) focus-visible:shadow-focus aria-[current=page]:bg-fg/7";

export function CloudThreadRow({ thread }: { thread: CloudThread }) {
  const host = useCloudHost(thread);

  return (
    <li data-thread-id={thread.id}>
      <Link
        tabIndex={0}
        to="/cloud/threads/$threadId"
        params={{ threadId: thread.id }}
        className={`${rowClass} h-9 text-label text-fg-secondary`}
      >
        <span className="min-w-0 flex-1 truncate">{thread.title}</span>
        <MachinePill {...host} />
      </Link>
    </li>
  );
}

type LinkedAgent = Exclude<ReturnType<typeof useFleetAgents>[number], { kind: "local" }>;

export function FleetAgentRow({ row }: { row: LinkedAgent }) {
  const { agent } = row;
  const location =
    row.kind === "remote"
      ? threadLocation(agent.primaryThreadId, row.environment.id)
      : { to: "/cloud/agents/$agentId" as const, params: { agentId: agent.id } };
  const avatar =
    "identiconStyle" in agent
      ? resolveBotAvatar(agent.identiconStyle, agent.id)
      : botAvatarFor(agent);

  return (
    <li>
      <Link tabIndex={0} {...location} data-agent-row={agent.id} className={`${rowClass} py-2`}>
        <BotIdenticon
          avatar={avatar}
          size="lg"
          mood={row.kind === "remote" ? "idle" : "sleeping"}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-body font-semibold text-fg-secondary">
              {agent.name}
            </span>
            {row.kind === "remote" ? (
              <MachinePill name={row.environment.name} online />
            ) : (
              <CloudAgentPill agent={row.agent} />
            )}
          </span>
          <span className="truncate text-label text-fg-muted">
            {agent.purpose || agent.projectName}
          </span>
        </span>
      </Link>
    </li>
  );
}

function CloudAgentPill({ agent }: { agent: CloudAgent }) {
  const host = useCloudHost(agent);

  return <MachinePill {...host} />;
}
