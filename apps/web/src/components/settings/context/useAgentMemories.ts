import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentMemory } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { useActiveWorkspace, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export interface AgentMemories {
  readonly memories: ReadonlyArray<AgentMemory>;
  readonly loading: boolean;
  readonly error: string | null;
  readonly reload: () => void;
}

/** Loads and follows the memories of `agents`, reading again whenever that set changes. */
export function useAgentMemories(agents: ReadonlyArray<Agent>): AgentMemories {
  const agentWork = useWorkspaceSelector((state) => state.agentWork);
  const { loadAgentDetail, searchMemories } = useWorkspaceActions();
  const { store } = useActiveWorkspace();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  const agentIds = agents
    .map((agent) => agent.id)
    .toSorted()
    .join(",");

  useEffect(() => {
    const wanted = new Set(agentIds.split(","));
    const state = store.getState();
    const targets = state.agents.filter((agent) => wanted.has(agent.id));
    setError(null);
    if (targets.length === 0) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    void Promise.all(
      targets.map(({ id }) =>
        state.agentWork[id] === undefined ? loadAgentDetail(id) : searchMemories(id, ""),
      ),
    ).then(
      () => {
        if (!cancelled) setLoading(false);
      },
      (cause: unknown) => {
        if (cancelled) return;
        setLoading(false);
        setError(describeApiError(cause, "Could not load memories."));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [agentIds, reloads, loadAgentDetail, searchMemories, store]);

  return {
    memories: agents.flatMap((agent) => agentWork[agent.id]?.memories ?? []),
    loading,
    error,
    reload: () => setReloads((count) => count + 1),
  };
}
