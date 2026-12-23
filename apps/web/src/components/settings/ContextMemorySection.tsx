import { agentChoices } from "@/lib/fleetSelectors.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AgentMemoriesGroup } from "./context/AgentMemoriesGroup.tsx";
import { ContextAccessGroup } from "./context/ContextAccessGroup.tsx";
import { SharedContextGroup } from "./context/SharedContextGroup.tsx";

export function ContextMemorySection() {
  const agents = agentChoices(useWorkspaceSelector((state) => state.agents));

  return (
    <>
      <SharedContextGroup />
      {agents.length > 0 && <ContextAccessGroup agents={agents} />}
      <AgentMemoriesGroup agents={agents} />
    </>
  );
}
