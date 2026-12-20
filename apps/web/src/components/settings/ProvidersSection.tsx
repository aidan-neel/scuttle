import {
  CloudOff as CloudOffIcon,
  Plus as PlusIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { useState } from "react";
import { Skeleton } from "skullet/react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { environmentConnectionState, useFleet } from "@/lib/fleet.tsx";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector, WorkspaceBoundary } from "@/lib/workspace.tsx";
import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog.tsx";
import { ModelList } from "./ModelList.tsx";
import {
  ProviderAuthScope,
  ProviderRowAction,
  ProviderRowStatus,
} from "./ProviderAuthControls.tsx";
import { WorkerSettingsGroup } from "./WorkerSettingsGroup.tsx";
import { SettingsGroup } from "./primitives.tsx";
import { isRemovableProviderInstance, ProviderRuntimeGroup } from "./ProviderRuntimeGroup.tsx";
import { ProviderSignInGroup } from "./ProviderSignInGroup.tsx";
import { ProvidersListSkeleton } from "./SettingsSkeletons.tsx";

const LOCAL_ENV = "local";

function ProviderRow({
  provider,
  selected,
  onSelect,
}: {
  readonly provider: ProviderSnapshot;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const { updateProvider } = useWorkspaceActions();
  const secondary = isRemovableProviderInstance(provider);

  return (
    <div
      className={cn(
        "group relative flex items-center gap-3 px-4 py-3 transition-colors duration-(--dur-hover)",
        selected ? "bg-fg/[0.05]" : "hover:bg-fg/[0.025]",
      )}
    >
      <button
        type="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={onSelect}
        className="absolute inset-0 cursor-pointer outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--color-edge-strong)]"
      >
        <span className="sr-only">Show {provider.name} settings</span>
      </button>
      <span
        className={cn(
          "pointer-events-none relative flex min-w-0 flex-1 items-center gap-3",
          !provider.enabled && !selected && "opacity-60 group-hover:opacity-100",
        )}
      >
        <BrandLogo brand={provider.kind} className="size-[1.1875rem] shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-body font-medium text-fg">{provider.name}</span>
            {provider.version !== undefined && (
              <span className="shrink-0 font-mono text-meta text-fg-muted">
                v{provider.version}
              </span>
            )}
            {secondary && (
              <span className="shrink-0 rounded-chip bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted">
                isolated
              </span>
            )}
          </span>
          <ProviderRowStatus provider={provider} />
        </span>
      </span>
      <div className="relative z-10 flex shrink-0 items-center gap-2.5">
        <ProviderRowAction provider={provider} />
        <Switch
          checked={provider.enabled}
          aria-label={`Enable ${provider.name}`}
          onCheckedChange={(enabled) => void updateProvider(provider.id, { enabled })}
        />
      </div>
    </div>
  );
}

function ProvidersForEnvironment({ machineName }: { readonly machineName: string | null }) {
  const loading = useWorkspaceSelector((s) => s.loading);
  const providers = useWorkspaceSelector((s) => s.providers);
  const { refreshProviders, refreshWorkspace } = useWorkspaceActions();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const active = providers.find((p) => p.id === selectedId) ?? providers[0] ?? null;
  const isInitialLoading = loading && providers.length === 0;

  const refresh = () => {
    setRefreshing(true);
    void refreshProviders().finally(() => {
      setRefreshing(false);
    });
  };

  const handleInstanceAdded = async (snapshot: ProviderSnapshot) => {
    await refreshWorkspace();
    setSelectedId(snapshot.id);
  };

  return (
    <ProviderAuthScope>
      <SettingsGroup
        title={
          machineName === null ? "Installed harnesses" : `Installed harnesses on ${machineName}`
        }
        action={
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setAddOpen(true)}>
              <Icon icon={PlusIcon} />
              Add account
            </Button>
            <Button variant="ghost" size="sm" disabled={refreshing} onClick={refresh}>
              <Icon icon={RefreshIcon} className={cn(refreshing && "animate-spin")} />
              Refresh all
            </Button>
          </div>
        }
      >
        {isInitialLoading ? (
          <Skeleton loading id="settings-providers" label="Loading providers">
            <ProvidersListSkeleton />
          </Skeleton>
        ) : providers.length === 0 ? (
          <div className="px-4 py-5 text-label text-fg-muted">No agent harnesses detected.</div>
        ) : (
          <div className="divide-y divide-line">
            {providers.map((provider) => (
              <ProviderRow
                key={provider.id}
                provider={provider}
                selected={active?.id === provider.id}
                onSelect={() => setSelectedId(provider.id)}
              />
            ))}
          </div>
        )}
      </SettingsGroup>

      {active !== null && (
        <div key={active.id} className="space-y-8">
          <ProviderSignInGroup provider={active} />
          <ProviderRuntimeGroup
            key={active.authMethod ?? "default"}
            provider={active}
            onDeleted={async () => {
              setSelectedId(null);
              await refreshWorkspace();
            }}
          />
          <section className="space-y-2">
            <h2 className="px-0.5 text-label font-medium text-fg-secondary">
              {active.name} models
            </h2>
            <ModelList provider={active} />
          </section>
        </div>
      )}

      <AddProviderInstanceDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onCreated={handleInstanceAdded}
      />
    </ProviderAuthScope>
  );
}

export function ProvidersSection() {
  const { machines, remotes } = useFleet();
  const localMachine = useLocalMachine();
  const [selectedEnv, setSelectedEnv] = useState<string>(LOCAL_ENV);
  const selectedMachine =
    selectedEnv === LOCAL_ENV
      ? null
      : (machines.find((entry) => entry.environment.id === selectedEnv) ?? null);
  const activeEnvId = selectedMachine === null ? LOCAL_ENV : selectedMachine.environment.id;
  const remoteController = selectedMachine === null ? null : (remotes.get(activeEnvId) ?? null);
  const localName = localMachine.linked?.name ?? localMachine.label;

  const pillClass = (selected: boolean) =>
    cn(
      "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
      selected
        ? "bg-fg/10 font-medium text-fg not-focus-visible:shadow-[inset_0_0_0_1px_var(--color-edge)]"
        : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
    );

  return (
    <div className="space-y-8">
      <WorkerSettingsGroup />
      {machines.length > 0 && (
        <div className="space-y-2">
          <div role="tablist" aria-label="Environment providers" className="flex flex-wrap gap-1.5">
            <button
              type="button"
              role="tab"
              tabIndex={0}
              aria-selected={activeEnvId === LOCAL_ENV}
              onClick={() => setSelectedEnv(LOCAL_ENV)}
              className={pillClass(activeEnvId === LOCAL_ENV)}
            >
              <span>{localName}</span>
              {localName !== "This machine" && (
                <span className="text-meta text-fg-muted">This machine</span>
              )}
            </button>
            {machines.map((machine) => {
              const id = machine.environment.id;
              const state = environmentConnectionState(machine);
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  tabIndex={0}
                  aria-selected={activeEnvId === id}
                  onClick={() => setSelectedEnv(id)}
                  className={pillClass(activeEnvId === id)}
                >
                  {state === "offline" && (
                    <Icon icon={CloudOffIcon} className="size-3.5 text-fg-faint" />
                  )}
                  <span>{machine.environment.name}</span>
                </button>
              );
            })}
          </div>
          <p className="px-0.5 text-meta text-fg-muted">
            Installed harnesses and sign-in stay local to each machine.
          </p>
        </div>
      )}

      {selectedMachine === null ? (
        <ProvidersForEnvironment
          key={LOCAL_ENV}
          machineName={machines.length > 0 ? localName : null}
        />
      ) : remoteController !== null ? (
        <WorkspaceBoundary key={activeEnvId} controller={remoteController}>
          <ProvidersForEnvironment machineName={selectedMachine.environment.name} />
        </WorkspaceBoundary>
      ) : (
        <SettingsGroup title={`Installed harnesses on ${selectedMachine.environment.name}`}>
          <div className="flex items-center gap-2.5 px-4 py-5 text-label text-fg-muted">
            <Icon icon={CloudOffIcon} className="size-4 shrink-0 text-fg-faint" />
            <span>
              {selectedMachine.environment.name} is offline. Reconnect it to view its installed
              harnesses or manage local sign-in.
            </span>
          </div>
        </SettingsGroup>
      )}
    </div>
  );
}
