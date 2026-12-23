import { describeApiError } from "@scuttle/client-runtime";
import type { Agent } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { useState } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { SettingsGroup, SettingsRow } from "../primitives.tsx";

export function ContextAccessGroup({ agents }: { readonly agents: ReadonlyArray<Agent> }) {
  const { updateAgent } = useWorkspaceActions();
  const [toggling, setToggling] = useState<Agent["id"] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggle = async (agent: Agent, useGlobalContext: boolean) => {
    if (toggling !== null) return;
    setToggling(agent.id);
    setError(null);
    try {
      await updateAgent(agent.id, { useGlobalContext });
    } catch (cause) {
      setError(describeApiError(cause, `Could not change shared context for ${agent.name}.`));
    } finally {
      setToggling(null);
    }
  };

  return (
    <SettingsGroup title="Agents using shared context">
      {agents.map((agent) => (
        <SettingsRow
          key={agent.id}
          title={
            <span className="flex min-w-0 items-center gap-2.5">
              <BotIdenticon avatar={botAvatarFor(agent)} size="row" />
              <span className="truncate">{agent.name}</span>
            </span>
          }
          control={
            <Switch
              checked={agent.useGlobalContext !== false}
              disabled={toggling === agent.id}
              aria-label={`Global Scuttle Context for ${agent.name}`}
              onCheckedChange={(next) => void toggle(agent, next)}
            />
          }
        />
      ))}
      {error !== null && (
        <p role="alert" className="px-4 py-2 text-label text-pretty text-danger">
          {error}
        </p>
      )}
    </SettingsGroup>
  );
}
