import {
  Check as CheckIcon,
  Plus as PlusIcon,
  TrashTwo as TrashTwoIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import {
  createScuttleApiClient,
  createScuttleUpdateApi,
  describeApiError,
} from "@scuttle/client-runtime";
import type { AntigravityAuthMethod, ProviderSnapshot } from "@scuttle/contracts";
import { useState } from "react";
import { Skeleton } from "skullet/react";
import { ProviderMarkLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { refreshFleetUpdates } from "@/lib/fleetUpdateStore.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AcpRegistryBrowser } from "./AcpRegistryBrowser.tsx";
import {
  ANTIGRAVITY_AUTH_OPTIONS,
  AddProviderInstanceDialog,
} from "./AddProviderInstanceDialog.tsx";
import { formatKeyValueLines, parseKeyValueLines } from "./mcpServersModel.ts";
import { ModelList } from "./ModelList.tsx";
import {
  ProviderAuthScope,
  ProviderRowAction,
  ProviderRowStatus,
} from "./ProviderAuthControls.tsx";
import {
  providerSummary,
  SettingsGroup,
  SettingsRow,
  StatusDot,
  TextField,
} from "./primitives.tsx";
import { ProviderSignInGroup } from "./ProviderSignInGroup.tsx";
import { ProvidersListSkeleton } from "./SettingsSkeletons.tsx";

const apiClient = createScuttleApiClient();
const updateApi = createScuttleUpdateApi();

const isRemovableInstance = (provider: ProviderSnapshot): boolean =>
  provider.isBuiltIn === false || provider.kind === "acp-registry" || provider.id !== provider.kind;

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
  const secondary = isRemovableInstance(provider);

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
        <ProviderMarkLogo
          kind={provider.kind}
          acpAgentId={provider.acpAgentId}
          name={provider.name}
          className="size-[1.1875rem] shrink-0"
        />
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
                {provider.acpDistribution ?? "isolated"}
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

interface RuntimeDraft {
  readonly binaryPath: string;
  readonly launchArgs: string;
  readonly homePath: string;
  readonly shadowHomePath: string;
  readonly authMethod: AntigravityAuthMethod;
  readonly envText: string;
}

const runtimeDraft = (provider: ProviderSnapshot): RuntimeDraft => ({
  binaryPath: provider.binaryPath,
  launchArgs: provider.launchArgs,
  homePath: provider.homePath ?? "",
  shadowHomePath: provider.shadowHomePath ?? "",
  authMethod: provider.authMethod ?? "oauth-personal",
  envText: formatKeyValueLines(provider.env ?? {}, "="),
});

const RUNTIME_TEXT_FIELDS = [
  { key: "binaryPath", title: "Binary override", placeholder: "Auto-detected" },
  { key: "launchArgs", title: "Launch arguments", placeholder: "None" },
  { key: "homePath", title: "Home path", placeholder: "Default" },
  { key: "shadowHomePath", title: "Shadow home", placeholder: "Default" },
] as const;

function ProviderRuntime({
  provider,
  onDeleted,
}: {
  readonly provider: ProviderSnapshot;
  readonly onDeleted: () => Promise<void>;
}) {
  const { updateProvider, refreshWorkspace } = useWorkspaceActions();
  const [draft, setDraft] = useState(() => runtimeDraft(provider));
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateNote, setUpdateNote] = useState<{
    readonly tone: "ok" | "error";
    readonly text: string;
  } | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const initial = runtimeDraft(provider);
  const authChanged = provider.kind === "antigravity" && draft.authMethod !== initial.authMethod;
  const dirty =
    draft.binaryPath !== initial.binaryPath ||
    draft.launchArgs !== initial.launchArgs ||
    draft.homePath !== initial.homePath ||
    draft.shadowHomePath !== initial.shadowHomePath ||
    authChanged ||
    draft.envText !== initial.envText;
  const edit = (patch: Partial<RuntimeDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const run = (patch: Parameters<typeof updateProvider>[1]) => {
    setUpdateNote(null);
    setBusy(true);
    void updateProvider(provider.id, patch).finally(() => {
      setBusy(false);
    });
  };

  const runUpdate = async () => {
    setUpdating(true);
    setUpdateNote(null);
    try {
      const result = await updateApi.applyProviderUpdate(provider.id);
      if (!result.ok) throw new Error(result.message);
      refreshFleetUpdates();
      setUpdateNote({ tone: "ok", text: result.message });
      await refreshWorkspace().catch(() =>
        setUpdateNote({ tone: "ok", text: result.message + " Re-check to refresh the version." }),
      );
    } catch (err) {
      setUpdateNote({
        tone: "error",
        text: describeApiError(err, `Failed to update ${provider.name}.`),
      });
    } finally {
      setUpdating(false);
    }
  };

  const canSelfUpdate =
    provider.kind === "acp-registry" ||
    (provider.kind !== "antigravity" && provider.status !== "unavailable");

  const signInCoversStatus =
    provider.status === "unauthenticated" || provider.status === "unavailable";
  const removable = isRemovableInstance(provider);

  return (
    <>
      <SettingsGroup
        title={`${provider.name} runtime`}
        action={
          <div className="flex items-center gap-1">
            {removable && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || updating}
                onClick={() => setConfirmDeleteOpen(true)}
                className="text-danger hover:text-danger"
              >
                <Icon icon={TrashTwoIcon} />
                Delete
              </Button>
            )}
            {canSelfUpdate && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || updating}
                onClick={() => void runUpdate()}
              >
                {updating ? (
                  <DotSpinner variant="working" label={`Updating ${provider.name}`} />
                ) : (
                  <Icon icon={DownloadIcon} />
                )}
                {updating ? "Updating…" : updateNote?.tone === "error" ? "Retry update" : "Update"}
              </Button>
            )}
            <Button variant="ghost" size="sm" disabled={busy || updating} onClick={() => run({})}>
              <Icon icon={RefreshIcon} className={cn(busy && "animate-spin")} />
              Re-check
            </Button>
          </div>
        }
      >
        {updateNote && (
          <div
            role={updateNote.tone === "error" ? "alert" : "status"}
            className={cn(
              "flex items-center gap-2 px-4 py-2 text-label wrap-anywhere",
              updateNote.tone === "error" ? "text-danger" : "text-success",
            )}
          >
            {updateNote.tone === "ok" && (
              <Icon icon={CheckIcon} className="size-4 shrink-0 motion-safe:animate-check-pop" />
            )}
            {updateNote.text}
          </div>
        )}
        {!signInCoversStatus && (
          <SettingsRow
            title="Status"
            control={
              <span className="inline-flex items-center gap-2 text-label text-fg-secondary">
                <StatusDot status={provider.status} className="size-2" />
                {providerSummary(provider)}
              </span>
            }
          />
        )}
        {provider.kind === "antigravity" && (
          <SettingsRow
            title="Auth method"
            description="How Antigravity signs in to Google. Only an Antigravity session can delegate to or message Antigravity."
            control={
              <Picker
                label={`${provider.name} auth method`}
                value={draft.authMethod}
                options={ANTIGRAVITY_AUTH_OPTIONS}
                onValueChange={(authMethod) => edit({ authMethod })}
                variant="field"
              />
            }
          />
        )}
        {RUNTIME_TEXT_FIELDS.map((field) => (
          <SettingsRow
            key={field.key}
            title={field.title}
            control={
              <TextField
                label={`${provider.name} ${field.title.toLowerCase()}`}
                value={draft[field.key]}
                onChange={(value) => edit({ [field.key]: value })}
                placeholder={field.placeholder}
              />
            }
          />
        ))}
        <div className="space-y-1.5 px-4 py-3">
          <div className="text-body text-fg">Environment variables</div>
          <textarea
            rows={2}
            aria-label={`${provider.name} environment variables`}
            value={draft.envText}
            onChange={(event) => edit({ envText: event.target.value })}
            placeholder="KEY=VALUE, one per line"
            spellCheck={false}
            className="w-full resize-none rounded-control bg-chrome p-2.5 font-mono text-meta text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus"
          />
        </div>
        {dirty && (
          <div className="flex items-center justify-end gap-2 bg-fg/[0.02] px-4 py-2.5">
            <Button variant="ghost" size="md" onClick={() => setDraft(initial)}>
              Discard
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={busy}
              onClick={() => {
                const parsedEnv = parseKeyValueLines(draft.envText, "=");
                run({
                  binaryPath: draft.binaryPath,
                  launchArgs: draft.launchArgs,
                  homePath: draft.homePath.trim() || null,
                  shadowHomePath: draft.shadowHomePath.trim() || null,
                  ...(authChanged ? { authMethod: draft.authMethod } : {}),
                  env: Object.keys(parsedEnv).length > 0 ? parsedEnv : null,
                });
              }}
            >
              Save changes
            </Button>
          </div>
        )}
      </SettingsGroup>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={`Delete ${provider.name}?`}
        description="Removes this provider account from Scuttle. Existing files in its shadow directory are left untouched."
        confirmLabel="Delete account"
        onConfirm={async () => {
          await apiClient.deleteProviderInstance(provider.id);
          await onDeleted();
        }}
      />
    </>
  );
}

export function ProvidersSection() {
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
        title="Installed harnesses"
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
          <ProviderRuntime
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

      <AcpRegistryBrowser onInstalled={handleInstanceAdded} />

      <AddProviderInstanceDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onCreated={handleInstanceAdded}
      />
    </ProviderAuthScope>
  );
}
