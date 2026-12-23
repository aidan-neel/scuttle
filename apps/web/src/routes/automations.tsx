import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Automations } from "@/components/agents/automations/Automations.tsx";
import { useThreadFilter } from "@/components/shell/threadFilter.tsx";
import { agentChoices, useResolvedAgent, useUnifiedAgents } from "@/lib/useFleetThreads.ts";
import { useWorkspaceSelector, WorkspaceBoundary } from "@/lib/workspace.tsx";
import { agentLocation } from "@/lib/workspaceScope.ts";

type Search = { agent?: string; automation?: string; run?: string };
export const Route = createFileRoute("/automations")({
  validateSearch: (raw: Record<string, unknown>): Search => {
    const search: Search = {};
    for (const key of ["agent", "automation", "run"] as const) {
      const value = raw[key];
      if (typeof value === "string" && value) search[key] = value;
    }
    return search;
  },
  component: AutomationsPage,
});

function AutomationsPage() {
  const { agent } = Route.useSearch();
  const { master } = useUnifiedAgents();
  const filter = useThreadFilter();
  const selected = useWorkspaceSelector((s) => s.selectedProjectId);
  const scratch = useWorkspaceSelector((s) => s.agents.find((a) => a.isDefault)?.projectId);
  if (agent) return <AgentWorkspace id={agent} />;
  if (master && scratch && (filter.projectId ?? selected) === scratch) {
    return <AgentWorkspace id={master.agent.id} />;
  }
  return <ProjectAutomations />;
}

function AgentWorkspace({ id }: { id: string }) {
  const resolved = useResolvedAgent(id);
  if (resolved.kind === "loading" || resolved.kind === "connecting")
    return <p className="m-auto">Loading automations…</p>;
  if (resolved.kind !== "live") return <p className="m-auto">Agent unavailable.</p>;
  return resolved.location === "remote" ? (
    <WorkspaceBoundary controller={resolved.controller}>
      <ProjectAutomations ownerId={id} />
    </WorkspaceBoundary>
  ) : (
    <ProjectAutomations ownerId={id} />
  );
}

function ProjectAutomations({ ownerId }: { ownerId?: string }) {
  const { agent, automation, run } = Route.useSearch();
  const navigate = useNavigate();
  const all = useWorkspaceSelector((s) => s.agents);
  const selected = useWorkspaceSelector((s) => s.selectedProjectId);
  const filter = useThreadFilter();
  const project = all.find((a) => a.id === ownerId)?.projectId ?? filter.projectId ?? selected;
  const agents = agentChoices(all.filter((a) => a.projectId === project));
  return (
    <Automations
      key={project}
      agents={agents}
      selected={automation}
      runId={run}
      select={(id, agentId = agent, runId) =>
        void navigate({
          to: "/automations",
          search: {
            ...(agentId && { agent: agentId }),
            ...(id && { automation: id }),
            ...(runId && { run: runId }),
          },
        })
      }
      conversation={(id) => void navigate(agentLocation(id))}
    />
  );
}
