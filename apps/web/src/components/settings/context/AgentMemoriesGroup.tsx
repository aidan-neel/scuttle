import { Plus as PlusIcon, User as UserIcon } from "@mynaui/icons-react";
import type { Agent } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { AgentMemoryPanel } from "@/components/agents/AgentMemoryPanel.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { SettingsEmpty, SettingsGroup, SettingsRow } from "../primitives.tsx";
import { AddMemoryForm } from "./AddMemoryForm.tsx";
import { useAgentMemories } from "./useAgentMemories.ts";

const agentOption = (agent: Agent): PickerOption<Agent["id"]> => ({
  value: agent.id,
  label: agent.name,
  icon: <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />,
});

export function AgentMemoriesGroup({ agents }: { readonly agents: ReadonlyArray<Agent> }) {
  const [picked, setPicked] = useState<Agent["id"] | "all">("all");
  const [adding, setAdding] = useState(false);

  const only = agents.find((agent) => agent.id === picked);
  const shown = only === undefined ? agents : [only];
  const { memories, loading, error, reload } = useAgentMemories(shown);
  const { createMemory, updateMemory, deleteMemory } = useWorkspaceActions();

  const agentOptions = agents.map(agentOption);
  const [firstAgent] = shown;
  if (firstAgent === undefined) {
    return (
      <SettingsGroup title="Agent memories">
        <SettingsEmpty
          icon={UserIcon}
          title="No agents yet"
          description="Create an agent to see and manage its memories here."
        />
      </SettingsGroup>
    );
  }

  return (
    <SettingsGroup
      title="Agent memories"
      action={
        <div className="flex items-center gap-1">
          {agents.length > 1 && (
            <Picker
              label="Show memories from"
              variant="ghost"
              value={only?.id ?? "all"}
              options={[{ value: "all", label: "All agents" }, ...agentOptions]}
              onValueChange={setPicked}
            />
          )}
          <Button
            tabIndex={0}
            variant="ghost"
            size="sm"
            disabled={adding}
            onClick={() => setAdding(true)}
          >
            <Icon icon={PlusIcon} />
            Add memory
          </Button>
        </div>
      }
    >
      <AnimatePresence initial={false}>
        {adding && (
          <HeightReveal key="add">
            <AddMemoryForm
              agentOptions={agentOptions}
              initialAgentId={firstAgent.id}
              onAdd={createMemory}
              onClose={() => setAdding(false)}
            />
          </HeightReveal>
        )}
      </AnimatePresence>

      {error !== null ? (
        <SettingsRow
          title={error}
          control={
            <Button tabIndex={0} onClick={reload}>
              Retry
            </Button>
          }
        />
      ) : loading && memories.length === 0 ? (
        <SettingsRow title={<span className="text-fg-muted">Loading memories…</span>} />
      ) : adding && memories.length === 0 ? null : (
        <AgentMemoryPanel
          key={picked}
          memories={memories}
          agents={only === undefined ? agents : []}
          onSetPinned={(memory, pinned) => updateMemory(memory.agentId, memory.id, { pinned })}
          onDelete={(memory) => deleteMemory(memory.agentId, memory.id)}
        />
      )}
    </SettingsGroup>
  );
}
