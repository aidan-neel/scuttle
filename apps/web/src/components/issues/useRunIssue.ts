import type { Agent, AgentIssue } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { agentComposerId } from "@/components/shell/AppShell.tsx";
import { focusWhenMounted } from "@/lib/editorReturnFocus.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";

export const issueRunner = (issue: AgentIssue, agents: ReadonlyArray<Agent>): Agent | undefined => {
  if (issue.assignedThreadId !== undefined) return undefined;

  const runnerId = issue.assignee.kind === "agent" ? issue.assignee.agentId : issue.agentId;

  return agents.find((agent) => agent.id === runnerId);
};

export function useRunIssue() {
  const navigate = useNavigate();
  const { assignIssue } = useWorkspaceActions();

  return async (issue: AgentIssue, runner: Agent) => {
    await assignIssue(issue.agentId, issue.id, { mode: "agent", agentId: runner.id });
    await navigate({ to: "/bots/$agentId", params: { agentId: runner.id } });
    focusWhenMounted(agentComposerId(runner.id));
  };
}
