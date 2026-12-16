import {
  type ModelTierConfig,
  type ModelTierScope,
  modelTierScopeKey,
  resolveEffectiveModelTiers,
  slotValue,
} from "@scuttle/contracts";
import { useState } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { type SegmentOption, SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { CustomRolesGroup } from "./CustomRolesGroup.tsx";
import { ModelStackGate } from "./ModelStackGate.tsx";
import { TaskRoles } from "./TaskRoles.tsx";
import { SettingsGroup } from "./primitives.tsx";
import { SeatGroupRow } from "./SeatGroupRow.tsx";
import type { StackScopeKind } from "./stackInheritance.tsx";

export type { StackScopeKind };

interface ModelStackSectionProps {
  readonly initialScope?: StackScopeKind | undefined;
  readonly initialProjectId?: string | undefined;
  readonly initialAgentId?: string | undefined;
}

const SCOPE_OPTIONS: ReadonlyArray<SegmentOption<StackScopeKind>> = [
  { value: "global", label: "Global" },
  { value: "project", label: "Project" },
  { value: "agent", label: "Head" },
];

const REVIEW_GROUPS = [
  { key: "panel", title: "Review", description: "2 to 6 distinct models review in parallel" },
  {
    key: "council",
    title: "Council",
    description: "3 or 4 vendors deliberate at high effort or above",
  },
] as const;

export function ModelStackSection({
  initialScope = "global",
  initialProjectId,
  initialAgentId,
}: ModelStackSectionProps) {
  const providers = useWorkspaceSelector((s) => s.providers);
  const projects = useWorkspaceSelector((s) => s.projects);
  const agents = useWorkspaceSelector((s) => s.agents);
  const modelTiers = useWorkspaceSelector((s) => s.modelTiers);
  const defaultModelSelection = useWorkspaceSelector((s) => s.defaultModelSelection);
  const { updateModelTiers, setModelStackEnabled } = useWorkspaceActions();

  const [resetScope, setResetScope] = useState<string | null>(null);
  const [scopeKind, setScopeKind] = useState<StackScopeKind>(initialScope);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    initialProjectId ?? projects[0]?.id ?? "",
  );
  const [selectedAgentId, setSelectedAgentId] = useState<string>(
    initialAgentId ?? agents[0]?.id ?? "",
  );
  const [saveError, setSaveError] = useState<string | null>(null);

  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;
  const activeAgent = agents.find((a) => a.id === selectedAgentId) ?? agents[0] ?? null;

  const activeScope: ModelTierScope | null =
    scopeKind === "global"
      ? { kind: "global" }
      : scopeKind === "project"
        ? activeProject
          ? { kind: "project", projectId: activeProject.id }
          : null
        : activeAgent
          ? { kind: "agent", agentId: activeAgent.id }
          : null;

  const currentLayer: ModelTierConfig =
    activeScope === null
      ? {}
      : activeScope.kind === "global"
        ? modelTiers.global
        : activeScope.kind === "project"
          ? (modelTiers.projects[activeScope.projectId] ?? {})
          : (modelTiers.agents[activeScope.agentId] ?? {});

  const resolved = resolveEffectiveModelTiers(
    modelTiers,
    activeScope?.kind === "project"
      ? { projectId: activeScope.projectId }
      : activeScope?.kind === "agent" && activeAgent
        ? { projectId: activeAgent.projectId, agentId: activeAgent.id }
        : undefined,
  );

  const effectiveProjectName =
    activeScope?.kind === "agent"
      ? activeAgent?.projectName
      : activeScope?.kind === "project"
        ? activeProject?.name
        : undefined;

  const hasAnyOverrides = Object.keys(currentLayer).length > 0;

  const save = (request: Promise<unknown>) => {
    setSaveError(null);
    void request.catch((error: unknown) => {
      setSaveError(error instanceof Error ? error.message : "Could not save model stack.");
    });
  };

  const persist = (nextConfig: ModelTierConfig) => {
    if (activeScope === null) return;
    save(updateModelTiers(activeScope, nextConfig));
  };

  const patchLayer = <K extends keyof ModelTierConfig>(
    key: K,
    value: ModelTierConfig[K] | undefined,
  ) => {
    const { [key]: _previous, ...rest } = currentLayer;
    persist(value === undefined ? rest : { ...currentLayer, [key]: value });
  };

  return (
    <ModelStackGate
      enabled={modelTiers.enabled}
      onEnabledChange={(enabled) => save(setModelStackEnabled(enabled))}
      error={saveError}
    >
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="Configuration scope"
            value={scopeKind}
            options={SCOPE_OPTIONS}
            onValueChange={setScopeKind}
            className="w-60"
          />

          {scopeKind === "project" && activeProject && (
            <Picker
              label="Project scope"
              value={activeProject.id}
              options={projects.map((p) => ({
                value: p.id,
                label: p.name,
                icon: <Identicon name={p.name} size="sm" className="size-3" />,
              }))}
              onValueChange={setSelectedProjectId}
            />
          )}

          {scopeKind === "agent" && activeAgent && (
            <Picker
              label="Head scope"
              value={activeAgent.id}
              options={agents.map((a) => ({
                value: a.id,
                label: `${a.name} (${a.projectName})`,
                icon: <BotIdenticon avatar={botAvatarFor(a)} size="sm" className="size-3" />,
              }))}
              onValueChange={setSelectedAgentId}
            />
          )}

          <span className="flex-1" />

          {hasAnyOverrides && activeScope && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setResetScope(modelTierScopeKey(activeScope))}
              className="text-fg-muted"
            >
              {scopeKind === "global" ? "Clear all" : "Reset overrides"}
            </Button>
          )}
        </div>
        {activeScope && (
          <p className="px-0.5 text-label text-fg-muted">
            {scopeKind === "global"
              ? "Defaults for every project and agent. Global changes sync across your linked environments."
              : scopeKind === "project"
                ? `Overrides for ${activeProject?.name ?? "this project"}. Anything unset inherits from Global.`
                : `Overrides for ${activeAgent?.name ?? "this agent"}. Anything unset inherits from its project, then Global.`}
          </p>
        )}
      </div>

      {activeScope && (
        <ConfirmDialog
          open={resetScope === modelTierScopeKey(activeScope)}
          onOpenChange={(open) => {
            if (!open) setResetScope(null);
          }}
          title={scopeKind === "global" ? "Clear global model stack?" : "Reset overrides?"}
          description={
            scopeKind === "global"
              ? "This clears global model choices, custom roles and review seats. Project and agent overrides stay in place."
              : "This removes local model choices, custom roles and review seats. Inherited settings will apply again."
          }
          confirmLabel={scopeKind === "global" ? "Clear all" : "Reset overrides"}
          onConfirm={() => updateModelTiers(activeScope, {}).then(() => undefined)}
        />
      )}
      {activeScope === null ? (
        <div className="rounded-card bg-panel px-4 py-6 text-center text-label text-fg-muted shadow-raised">
          {scopeKind === "project"
            ? "Add a project first to set per-project models."
            : "Create an agent first to customize its models."}
        </div>
      ) : (
        <>
          <TaskRoles
            providers={providers}
            layer={currentLayer}
            resolved={resolved}
            scopeKind={scopeKind}
            projectName={effectiveProjectName}
            onChange={patchLayer}
          />

          <CustomRolesGroup
            key={modelTierScopeKey(activeScope)}
            roles={resolved.customRoles}
            local={currentLayer.customRoles ?? []}
            scope={scopeKind}
            providers={providers}
            onChange={(roles) => patchLayer("customRoles", roles.length ? roles : undefined)}
          />

          <SettingsGroup
            key={`${scopeKind}-${activeProject?.id ?? ""}-${activeAgent?.id ?? ""}`}
            title="Review groups"
            description="Multi-model reviews that workflows can call on."
          >
            {REVIEW_GROUPS.map((group) => {
              const slot = resolved[group.key];
              return (
                <SeatGroupRow
                  key={group.key}
                  group={group.key}
                  title={group.title}
                  description={group.description}
                  seats={slotValue(slot) ?? []}
                  source={slot.kind === "set" ? slot.source : null}
                  scopeKind={scopeKind}
                  projectName={effectiveProjectName}
                  overridden={currentLayer[group.key] !== undefined}
                  providers={providers}
                  fallbackSelection={defaultModelSelection}
                  onChange={(next) =>
                    patchLayer(group.key, next.length > 0 ? [...next] : undefined)
                  }
                  onReset={() => patchLayer(group.key, undefined)}
                />
              );
            })}
          </SettingsGroup>
        </>
      )}
    </ModelStackGate>
  );
}
