import { describeApiError } from "@scuttle/client-runtime";
import { GLOBAL_AGENT_CONTEXT_MAX_CHARS, type Agent, type AgentMemory } from "@scuttle/contracts";
import { useEffect, useId, useState } from "react";
import { AgentMemoryPanel } from "@/components/agents/AgentMemoryPanel.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { agentChoices } from "@/lib/fleetSelectors.ts";
import { cn } from "@/lib/utils";
import { useActiveWorkspace, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";

type MemoryFilter = "all" | Agent["id"];

const updatedLabel = (updatedAt: string | null): string => {
  if (updatedAt === null) return "Never saved";
  const age = formatRelativeAge(updatedAt);
  return age === "now" ? "Updated now" : `Updated ${age} ago`;
};

function GlobalContextGroup({ agents }: { readonly agents: ReadonlyArray<Agent> }) {
  const globalAgentContext = useWorkspaceSelector((state) => state.globalAgentContext);
  const { updateAgent, updateGlobalAgentContext } = useWorkspaceActions();
  const textareaId = useId();
  const [draft, setDraft] = useState<{
    readonly source: string;
    readonly value: string;
  } | null>(null);
  const [toggling, setToggling] = useState<Agent["id"] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const content = globalAgentContext.content;
  const value = draft === null || draft.source !== content ? content : draft.value;
  const dirty = value !== content;
  const overLimit = value.length > GLOBAL_AGENT_CONTEXT_MAX_CHARS;
  const counter = `${value.length.toLocaleString("en-US")} / ${GLOBAL_AGENT_CONTEXT_MAX_CHARS.toLocaleString("en-US")}`;

  const save = async () => {
    if (saving || !dirty || overLimit) return;
    setSaving(true);
    setError(null);
    try {
      await updateGlobalAgentContext({ content: value, mode: "replace" });
      setDraft(null);
    } catch (cause) {
      setError(describeApiError(cause, "Could not save the global context file."));
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (agent: Agent, next: boolean) => {
    if (toggling !== null) return;
    setToggling(agent.id);
    setError(null);
    try {
      await updateAgent(agent.id, { useGlobalContext: next });
    } catch (cause) {
      setError(describeApiError(cause, "Could not update global context sharing."));
    } finally {
      setToggling(null);
    }
  };

  return (
    <SettingsGroup
      title="Global Scuttle Context"
      description="Shared Markdown included in every agent's turns by default. Agents can read and update it automatically with their tools, and you can opt individual agents out below."
    >
      <div className="flex flex-col gap-2.5 px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={textareaId} className="text-label text-fg-muted">
            Shared context file
          </label>
          <span
            title={globalAgentContext.updatedAt ?? undefined}
            className="text-meta text-fg-faint tabular-nums"
          >
            {updatedLabel(globalAgentContext.updatedAt)}
          </span>
        </div>
        <textarea
          id={textareaId}
          rows={6}
          value={value}
          maxLength={GLOBAL_AGENT_CONTEXT_MAX_CHARS}
          spellCheck={false}
          placeholder="Write shared Markdown context for agents…"
          onChange={(event) => setDraft({ source: content, value: event.target.value })}
          className="min-h-24 w-full resize-y rounded-control bg-chrome px-2.5 py-2 font-mono text-label leading-5 text-fg shadow-raised outline-none placeholder:text-fg-faint focus-visible:shadow-focus"
        />
        <div className="flex items-center justify-between gap-2">
          <span
            className={cn("text-meta tabular-nums", overLimit ? "text-danger" : "text-fg-faint")}
          >
            {counter}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={saving || !dirty || overLimit}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : "Save context"}
          </Button>
        </div>
        {error !== null && (
          <p role="alert" className="text-meta text-pretty text-danger">
            {error}
          </p>
        )}
      </div>

      {agents.length > 0 && (
        <SettingsRow
          title="Per-agent access"
          description="Choose which agents include the shared context in their turns."
        />
      )}
      {agents.map((agent) => (
        <SettingsRow
          key={agent.id}
          title={agent.name}
          description={
            agent.useGlobalContext === false
              ? "Opted out of Global Scuttle Context"
              : "Included in Global Scuttle Context"
          }
          control={
            <Switch
              checked={agent.useGlobalContext !== false}
              disabled={toggling !== null}
              aria-label={`Global Scuttle Context for ${agent.name}`}
              onCheckedChange={(next) => void toggle(agent, next)}
            />
          }
        />
      ))}
    </SettingsGroup>
  );
}

function AgentMemoriesGroup({ agents }: { readonly agents: ReadonlyArray<Agent> }) {
  const agentWork = useWorkspaceSelector((state) => state.agentWork);
  const { loadAgentDetail, searchMemories, updateMemory, deleteMemory } = useWorkspaceActions();
  const workspace = useActiveWorkspace();
  const [filter, setFilter] = useState<MemoryFilter>("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const activeFilter =
    filter === "all" || agents.some((agent) => agent.id === filter) ? filter : "all";
  const agentIdsKey = agents
    .map((agent) => agent.id)
    .toSorted()
    .join(",");

  useEffect(() => {
    const state = workspace.store.getState();
    const targets =
      activeFilter === "all"
        ? state.agents.map((agent) => agent.id)
        : state.agents.some((agent) => agent.id === activeFilter)
          ? [activeFilter]
          : [];
    if (targets.length === 0) {
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void Promise.all(
      targets.map((agentId) =>
        state.agentWork[agentId] === undefined
          ? loadAgentDetail(agentId)
          : searchMemories(agentId, ""),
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
  }, [activeFilter, agentIdsKey, reloadToken, loadAgentDetail, searchMemories, workspace]);

  const visibleMemories =
    activeFilter === "all"
      ? agents.flatMap((agent) => agentWork[agent.id]?.memories ?? [])
      : (agentWork[activeFilter]?.memories ?? []);
  const agentNames = Object.fromEntries(agents.map((agent) => [agent.id, agent.name]));

  const setPinned = (memory: AgentMemory, pinned: boolean) =>
    updateMemory(memory.agentId, memory.id, { pinned });
  const remove = (memory: AgentMemory) => deleteMemory(memory.agentId, memory.id);

  return (
    <SettingsGroup
      title="Agent Memories"
      description="Agents save and recall durable memories automatically. Inspect, pin, or delete them here."
    >
      {agents.length === 0 ? (
        <SettingsRow
          title="No agents yet"
          description="Create an agent to see and manage its memories here."
        />
      ) : (
        <>
          <div
            role="group"
            aria-label="Filter memories by agent"
            className="flex flex-wrap items-center gap-1.5 px-4 py-3"
          >
            <Button
              type="button"
              size="sm"
              variant={activeFilter === "all" ? "secondary" : "ghost"}
              aria-pressed={activeFilter === "all"}
              onClick={() => setFilter("all")}
            >
              All agents
            </Button>
            {agents.map((agent) => (
              <Button
                key={agent.id}
                type="button"
                size="sm"
                variant={activeFilter === agent.id ? "secondary" : "ghost"}
                aria-pressed={activeFilter === agent.id}
                onClick={() => setFilter(agent.id)}
              >
                {agent.name}
              </Button>
            ))}
          </div>
          {error !== null ? (
            <SettingsRow
              title={error}
              control={
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setReloadToken((token) => token + 1)}
                >
                  Retry
                </Button>
              }
            />
          ) : loading && visibleMemories.length === 0 ? (
            <SettingsRow title="Loading memories…" />
          ) : (
            <div className="px-4 py-3">
              <AgentMemoryPanel
                memories={visibleMemories}
                agentNames={activeFilter === "all" ? agentNames : undefined}
                emptyMessage={
                  activeFilter === "all"
                    ? "No memories yet. Agents save what they learn as they work."
                    : undefined
                }
                onSetPinned={setPinned}
                onDelete={remove}
              />
            </div>
          )}
        </>
      )}
    </SettingsGroup>
  );
}

export function ContextMemorySection() {
  const agents = agentChoices(useWorkspaceSelector((state) => state.agents));

  return (
    <>
      <GlobalContextGroup agents={agents} />
      <AgentMemoriesGroup agents={agents} />
    </>
  );
}
