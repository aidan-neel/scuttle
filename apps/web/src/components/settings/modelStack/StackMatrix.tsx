import {
  type ModelTierConfig,
  type ModelTierScope,
  type ProviderSnapshot,
  type ScopedModelTierConfigs,
  modelTierScopeKey,
  resolveEffectiveModelTiers,
  slotValue,
} from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { useState } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { type SegmentOption, SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { SettingsGroup } from "../primitives.tsx";

import { CustomRolesGroup } from "./CustomRolesGroup.tsx";
import { SeatGroupRow } from "./SeatGroupRow.tsx";
import type { StackScopeKind } from "./stackInheritance.tsx";
import { TaskRoles } from "./TaskRoles.tsx";

interface StackEditorProps {
  readonly tiers: ScopedModelTierConfigs;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly onSave: (scope: ModelTierScope, config: ModelTierConfig) => Promise<void>;
}

const SCOPE_OPTIONS: ReadonlyArray<SegmentOption<StackScopeKind>> = [
  { value: "global", label: "Global" },
  { value: "project", label: "Project" },
  { value: "agent", label: "Bot" },
];

const REVIEW_GROUPS = [
  { key: "panel", title: "Review" },
  { key: "council", title: "Council" },
] as const;

const RESET_COPY = {
  global: {
    action: "Clear all",
    title: "Clear global model stack?",
    description:
      "This clears global models, custom roles and seats. Project and bot overrides stay in place.",
  },
  override: {
    action: "Reset overrides",
    title: "Reset overrides?",
    description: "This removes the models, custom roles and seats set here.",
  },
} as const;

/** Every role and seat of the stack, for one scope at a time. */
export function StackMatrix({ tiers, providers, onSave }: StackEditorProps) {
  const projects = useWorkspaceSelector((s) => s.projects);
  const agents = useWorkspaceSelector((s) => s.agents);
  const defaultModelSelection = useWorkspaceSelector((s) => s.defaultModelSelection);
  const [scopeKind, setScopeKind] = useState<StackScopeKind>("global");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const project = projects.find((item) => item.id === projectId) ?? projects[0];
  const agent = agents.find((item) => item.id === agentId) ?? agents[0];

  const target = ((): {
    readonly scope: ModelTierScope;
    readonly layer: ModelTierConfig;
    readonly projectName?: string;
    readonly lookup?: { readonly projectId?: string; readonly agentId?: string };
  } | null => {
    switch (scopeKind) {
      case "global":
        return { scope: { kind: "global" }, layer: tiers.global };
      case "project":
        return project === undefined
          ? null
          : {
              scope: { kind: "project", projectId: project.id },
              layer: tiers.projects[project.id] ?? {},
              projectName: project.name,
              lookup: { projectId: project.id },
            };
      case "agent":
        return agent === undefined
          ? null
          : {
              scope: { kind: "agent", agentId: agent.id },
              layer: tiers.agents[agent.id] ?? {},
              projectName: agent.projectName,
              lookup: { projectId: agent.projectId, agentId: agent.id },
            };
    }
  })();

  const resetCopy = RESET_COPY[scopeKind === "global" ? "global" : "override"];

  return (
    <>
      <div className="-mb-5 flex min-h-8 flex-wrap items-center gap-2">
        <SegmentedControl
          label="Scope"
          value={scopeKind}
          options={SCOPE_OPTIONS}
          onValueChange={setScopeKind}
          className="w-60"
        />
        {scopeKind === "project" && project !== undefined && (
          <Picker
            label="Project"
            value={project.id}
            options={projects.map((item) => ({
              value: item.id,
              label: item.name,
              icon: <Identicon name={item.name} size="sm" className="size-3" />,
            }))}
            onValueChange={setProjectId}
          />
        )}
        {scopeKind === "agent" && agent !== undefined && (
          <Picker
            label="Bot"
            value={agent.id}
            options={agents.map((item) => ({
              value: item.id,
              label: `${item.name} (${item.projectName})`,
              icon: <BotIdenticon avatar={botAvatarFor(item)} size="sm" className="size-3" />,
            }))}
            onValueChange={setAgentId}
          />
        )}
        {target !== null && Object.keys(target.layer).length > 0 && (
          <Button
            tabIndex={0}
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => setConfirming(true)}
          >
            {resetCopy.action}
          </Button>
        )}
      </div>
      {target === null ? (
        <p className="rounded-card bg-panel shadow-raised px-4 py-6 text-center text-label text-fg-muted">
          {scopeKind === "project" ? "No projects yet" : "No bots yet"}
        </p>
      ) : (
        <>
          <ScopeRoles
            key={modelTierScopeKey(target.scope)}
            {...target}
            scopeKind={scopeKind}
            tiers={tiers}
            providers={providers}
            fallbackSelection={defaultModelSelection}
            onSave={onSave}
          />
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={resetCopy.title}
            description={resetCopy.description}
            confirmLabel={resetCopy.action}
            onConfirm={() => onSave(target.scope, {})}
          />
        </>
      )}
    </>
  );
}

function ScopeRoles({
  scope,
  layer,
  projectName,
  lookup,
  scopeKind,
  tiers,
  providers,
  fallbackSelection,
  onSave,
}: StackEditorProps & {
  readonly scope: ModelTierScope;
  readonly layer: ModelTierConfig;
  readonly projectName?: string;
  readonly lookup?: { readonly projectId?: string; readonly agentId?: string };
  readonly scopeKind: StackScopeKind;
  readonly fallbackSelection: Parameters<typeof SeatGroupRow>[0]["fallbackSelection"];
}) {
  const resolved = resolveEffectiveModelTiers(tiers, lookup);

  const patch = <K extends keyof ModelTierConfig>(
    key: K,
    value: ModelTierConfig[K] | undefined,
  ) => {
    const { [key]: _previous, ...rest } = layer;
    void onSave(scope, value === undefined ? rest : { ...layer, [key]: value });
  };

  return (
    <>
      <TaskRoles
        providers={providers}
        layer={layer}
        resolved={resolved}
        scopeKind={scopeKind}
        projectName={projectName}
        onChange={patch}
      />
      <CustomRolesGroup
        roles={resolved.customRoles}
        local={layer.customRoles ?? []}
        scope={scopeKind}
        providers={providers}
        onChange={(roles) => patch("customRoles", roles.length > 0 ? roles : undefined)}
      />
      <SettingsGroup title="Review seats">
        {REVIEW_GROUPS.map(({ key, title }) => {
          const slot = resolved[key];
          return (
            <SeatGroupRow
              key={key}
              group={key}
              title={title}
              seats={slotValue(slot) ?? []}
              source={slot.kind === "set" ? slot.source : null}
              scopeKind={scopeKind}
              projectName={projectName}
              overridden={layer[key] !== undefined}
              providers={providers}
              fallbackSelection={fallbackSelection}
              onChange={(next) => patch(key, next.length > 0 ? [...next] : undefined)}
              onReset={() => patch(key, undefined)}
            />
          );
        })}
      </SettingsGroup>
    </>
  );
}
