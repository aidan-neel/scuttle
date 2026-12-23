import { Plus as PlusIcon } from "@mynaui/icons-react";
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
import { SettingsGroup, SettingsRow } from "../primitives.tsx";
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
        <SettingsRow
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
        <Button variant="quiet" disabled={adding} className="-my-1" onClick={() => setAdding(true)}>
          <Icon icon={PlusIcon} />
          Add memory
        </Button>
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
        <SettingsRow title={error} control={<Button onClick={reload}>Retry</Button>} />
      ) : loading && memories.length === 0 ? (
        <SettingsRow title={<span className="text-fg-muted">Loading memories…</span>} />
      ) : (
        <AgentMemoryPanel
          key={picked}
          memories={memories}
          agents={only === undefined ? agents : []}
          filter={
            agents.length > 1 && (
              <Picker
                label="Show memories from"
                variant="field"
                value={only?.id ?? "all"}
                options={[{ value: "all", label: "All agents" }, ...agentOptions]}
                onValueChange={setPicked}
              />
            )
          }
          onSetPinned={(memory, pinned) => updateMemory(memory.agentId, memory.id, { pinned })}
          onDelete={(memory) => deleteMemory(memory.agentId, memory.id)}
        />
      )}
    </SettingsGroup>
  );
}
