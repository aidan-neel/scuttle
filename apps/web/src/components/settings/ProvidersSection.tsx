import {
  CloudOff as CloudOffIcon,
  Plus as PlusIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { Skeleton } from "skullet/react";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { environmentConnectionState, useFleet } from "@/lib/fleet.tsx";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector, WorkspaceBoundary } from "@/lib/workspace.tsx";
import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog.tsx";
import {
  ProviderAuthScope,
  ProviderRowAction,
  ProviderRowStatus,
} from "./ProviderAuthControls.tsx";
import { isRemovableProviderInstance, ProviderDetail } from "./ProviderDetail.tsx";
import { WorkerSettingsGroup } from "./WorkerSettingsGroup.tsx";
import { ProvidersListSkeleton } from "./SettingsSkeletons.tsx";

const LOCAL_ENV = "local";

export function ProvidersSection() {
  const { machines, remotes } = useFleet();
  const localMachine = useLocalMachine();
  const [selectedEnv, setSelectedEnv] = useState<string>(LOCAL_ENV);
  const selectedMachine =
    machines.find((machine) => machine.environment.id === selectedEnv) ?? null;
  const remoteController =
    selectedMachine === null ? null : (remotes.get(selectedMachine.environment.id) ?? null);

  const environmentOptions: ReadonlyArray<PickerOption<string>> = [
    { value: LOCAL_ENV, label: localMachine.linked?.name ?? localMachine.label },
    ...machines.map((machine) => ({
      value: machine.environment.id,
      label: machine.environment.name,
      icon:
        environmentConnectionState(machine) === "offline" ? (
          <Icon icon={CloudOffIcon} className="text-fg-faint" />
        ) : undefined,
    })),
  ];
  const environmentPicker = machines.length > 0 && (
    <Picker
      label="Machine"
      value={selectedMachine?.environment.id ?? LOCAL_ENV}
      options={environmentOptions}
      onValueChange={setSelectedEnv}
      variant="field"
      className="max-w-44"
    />
  );

  if (selectedMachine === null) {
    return <ProvidersForEnvironment key={LOCAL_ENV} environmentPicker={environmentPicker} />;
  }

  if (remoteController === null) {
    return (
      <ProvidersFrame actions={environmentPicker}>
        <div className="flex items-center gap-2.5 px-3 py-4 text-body text-fg-muted">
          <Icon icon={CloudOffIcon} className="size-4 shrink-0 text-fg-faint" />
          {selectedMachine.environment.name}{" "}
          {selectedMachine.environment.status === "idle"
            ? "isn’t connected. Connect to it under Environments"
            : "is offline. Reconnect it"}{" "}
          to manage its providers.
        </div>
      </ProvidersFrame>
    );
  }

  return (
    <WorkspaceBoundary key={selectedMachine.environment.id} controller={remoteController}>
      <ProvidersForEnvironment environmentPicker={environmentPicker} />
    </WorkspaceBoundary>
  );
}

function ProvidersFrame({
  actions,
  children,
}: {
  readonly actions: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="absolute inset-0 flex flex-col">
      <header
        onDoubleClick={handleDesktopDragDoubleClick}
        className="desktop-drag flex h-14 shrink-0 items-center gap-2 pr-3 pl-5 md:pr-[calc(0.75rem+var(--desktop-controls-inset))]"
      >
        <ExpandSidebarButton
          className="-mr-2"
          contentClassName="pr-2"
          buttonClassName="-mr-0.5 ml-[max(-0.625rem,calc(var(--desktop-mac-canvas-inset)-1.25rem))]"
        />
        <h1 className="mr-auto text-title font-medium text-fg">Providers</h1>
        <div className="desktop-no-drag flex min-w-0 items-center gap-1.5">{actions}</div>
      </header>
      <div className="@container min-h-0 flex-1 px-2 pb-2">
        <div className="scrollbar-none flex h-full flex-col gap-2 overflow-y-auto @4xl:flex-row @4xl:overflow-hidden">
          {children}
        </div>
      </div>
    </section>
  );
}

function ProvidersForEnvironment({ environmentPicker }: { readonly environmentPicker: ReactNode }) {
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
      <ProvidersFrame
        actions={
          <>
            {environmentPicker}
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label="Refresh all"
              disabled={refreshing}
              onClick={refresh}
            >
              <Icon icon={RefreshIcon} className={cn(refreshing && "motion-safe:animate-spin")} />
            </Button>
            <Button variant="keycap" size="lg" onClick={() => setAddOpen(true)}>
              <Icon icon={PlusIcon} />
              Add account
            </Button>
          </>
        }
      >
        <div className="scrollbar-none shrink-0 @4xl:min-h-0 @4xl:min-w-0 @4xl:flex-1 @4xl:shrink @4xl:overflow-y-auto">
          {isInitialLoading ? (
            <Skeleton loading id="settings-providers" label="Loading providers">
              <ProvidersListSkeleton />
            </Skeleton>
          ) : providers.length === 0 ? (
            <div className="px-3 py-4 text-body text-fg-muted">No agent harnesses detected.</div>
          ) : (
            <>
              {providers.map((provider) => (
                <ProviderRow
                  key={provider.id}
                  provider={provider}
                  selected={active?.id === provider.id}
                  onSelect={() => setSelectedId(provider.id)}
                />
              ))}
              <div className="mt-4 px-1">
                <WorkerSettingsGroup />
              </div>
            </>
          )}
        </div>

        {active !== null && (
          <aside
            key={active.id}
            aria-label={`${active.name} settings`}
            className="scrollbar-none shrink-0 rounded-row bg-panel shadow-raised px-1 @4xl:w-[29rem] @4xl:overflow-y-auto"
          >
            <ProviderDetail
              provider={active}
              onDeleted={async () => {
                setSelectedId(null);
                await refreshWorkspace();
              }}
            />
          </aside>
        )}
      </ProvidersFrame>

      <AddProviderInstanceDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onCreated={handleInstanceAdded}
      />
    </ProviderAuthScope>
  );
}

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

  return (
    <div
      className={cn(
        "group relative flex h-12 items-center gap-3 rounded-row px-3 transition-colors duration-(--dur-hover)",
        selected ? "bg-fg/9" : "hover:bg-fg/4",
      )}
    >
      <button
        type="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={onSelect}
        className="absolute inset-0 cursor-pointer rounded-row outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--color-edge-strong)]"
      >
        <span className="sr-only">Show {provider.name} settings</span>
      </button>
      <span
        className={cn(
          "pointer-events-none relative flex min-w-0 flex-1 items-center gap-3 text-body",
          !provider.enabled && !selected && "opacity-60 group-hover:opacity-100",
        )}
      >
        <BrandLogo brand={provider.kind} className="size-5 shrink-0" />
        <span className="flex w-36 shrink-0 items-center gap-2">
          <span className="truncate text-fg" title={provider.name}>
            {provider.name}
          </span>
          {isRemovableProviderInstance(provider) && (
            <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
              Isolated
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <ProviderRowStatus provider={provider} />
        </span>
      </span>
      <div className="relative z-10 flex shrink-0 items-center gap-3">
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
