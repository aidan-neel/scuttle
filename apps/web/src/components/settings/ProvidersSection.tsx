import {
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
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace.tsx";
import { AcpRegistryBrowser } from "./AcpRegistryBrowser.tsx";
import {
  ANTIGRAVITY_AUTH_OPTIONS,
  AddProviderInstanceDialog,
  formatEnvLines,
  parseEnvLines,
} from "./AddProviderInstanceDialog.tsx";
import { ModelList } from "./ModelList.tsx";
import {
  providerSummary,
  SettingsGroup,
  SettingsRow,
  StatusDot,
  TextField,
} from "./primitives.tsx";
import { ProvidersListSkeleton } from "./SettingsSkeletons.tsx";

const apiClient = createScuttleApiClient();
const updateApi = createScuttleUpdateApi();

function ProviderBrandIcon({ provider }: { readonly provider: ProviderSnapshot }) {
  return (
    <ProviderMarkLogo
      kind={provider.kind}
      {...(provider.acpAgentId ? { acpAgentId: provider.acpAgentId } : {})}
      name={provider.name}
      className="size-[1.1875rem] shrink-0"
    />
  );
}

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
  const { updateProvider } = useWorkspace();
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
        <ProviderBrandIcon provider={provider} />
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
          <span className="mt-0.5 flex items-center gap-1.5 text-label text-fg-muted">
            <StatusDot status={provider.status} className="size-1.5" />
            <span className="truncate">{providerSummary(provider)}</span>
          </span>
        </span>
      </span>
      <div className="relative z-10 shrink-0">
        <Switch
          checked={provider.enabled}
          aria-label={`Enable ${provider.name}`}
          onCheckedChange={(enabled) => void updateProvider(provider.id, { enabled })}
        />
      </div>
    </div>
  );
}

function ProviderRuntime({
  provider,
  onDeleted,
}: {
  readonly provider: ProviderSnapshot;
  readonly onDeleted: () => Promise<void>;
}) {
  const { updateProvider, refreshWorkspace } = useWorkspace();
  const [binaryPath, setBinaryPath] = useState(provider.binaryPath);
  const [launchArgs, setLaunchArgs] = useState(provider.launchArgs);
  const [homePath, setHomePath] = useState(provider.homePath ?? "");
  const [shadowHomePath, setShadowHomePath] = useState(provider.shadowHomePath ?? "");
  const [authMethod, setAuthMethod] = useState<AntigravityAuthMethod>(
    provider.authMethod ?? "oauth-personal",
  );
  const [envText, setEnvText] = useState(() => formatEnvLines(provider.env));
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateNote, setUpdateNote] = useState<{
    readonly tone: "ok" | "error";
    readonly text: string;
  } | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const initialEnvText = formatEnvLines(provider.env);
  const initialAuthMethod: AntigravityAuthMethod = provider.authMethod ?? "oauth-personal";
  const dirty =
    binaryPath !== provider.binaryPath ||
    launchArgs !== provider.launchArgs ||
    homePath !== (provider.homePath ?? "") ||
    shadowHomePath !== (provider.shadowHomePath ?? "") ||
    (provider.kind === "antigravity" && authMethod !== initialAuthMethod) ||
    envText !== initialEnvText;

  const run = (patch: Parameters<typeof updateProvider>[1]) => {
    setBusy(true);
    void updateProvider(provider.id, patch).finally(() => {
      setBusy(false);
    });
  };

  const runUpdate = async () => {
    setUpdating(true);
    setUpdateNote(null);
    try {
      const res = await updateApi.applyProviderUpdate(provider.id);
      setUpdateNote({ tone: "ok", text: res.message });
      await refreshWorkspace();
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

  const needsAttention = provider.status === "unauthenticated" || provider.status === "unavailable";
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
                {updating ? "Updating…" : "Update"}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={busy || updating}
              onClick={() => void run({})}
            >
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
              "px-4 py-2 text-label",
              updateNote.tone === "error" ? "text-danger" : "text-success",
            )}
          >
            {updateNote.text}
          </div>
        )}
        <SettingsRow
          title="Status"
          description={needsAttention ? (provider.message ?? provider.setupHint) : undefined}
          control={
            <span className="inline-flex items-center gap-2 text-label text-fg-secondary">
              <StatusDot status={provider.status} className="size-2" />
              {providerSummary(provider)}
            </span>
          }
        />
        {provider.kind === "antigravity" && (
          <SettingsRow
            title="Auth method"
            description="Personal Google OAuth is limited to interactive sessions. Use Gemini API Key, Vertex AI, or Gemini Enterprise for scheduled tasks, PR watches, and delegations."
            control={
              <Picker
                label={`${provider.name} auth method`}
                value={authMethod}
                options={ANTIGRAVITY_AUTH_OPTIONS}
                onValueChange={setAuthMethod}
                variant="field"
              />
            }
          />
        )}
        <SettingsRow
          title="Binary override"
          control={
            <TextField
              label={`${provider.name} binary override`}
              value={binaryPath}
              onChange={setBinaryPath}
              placeholder="Auto-detected"
            />
          }
        />
        <SettingsRow
          title="Launch arguments"
          control={
            <TextField
              label={`${provider.name} launch arguments`}
              value={launchArgs}
              onChange={setLaunchArgs}
              placeholder="None"
            />
          }
        />
        <SettingsRow
          title="Home path"
          control={
            <TextField
              label={`${provider.name} home path`}
              value={homePath}
              onChange={setHomePath}
              placeholder="Default"
            />
          }
        />
        <SettingsRow
          title="Shadow home"
          control={
            <TextField
              label={`${provider.name} shadow home`}
              value={shadowHomePath}
              onChange={setShadowHomePath}
              placeholder="Default"
            />
          }
        />
        <div className="space-y-1.5 px-4 py-3">
          <div className="text-body text-fg">Environment variables</div>
          <textarea
            rows={2}
            aria-label={`${provider.name} environment variables`}
            value={envText}
            onChange={(e) => setEnvText(e.target.value)}
            placeholder="KEY=VALUE, one per line"
            spellCheck={false}
            className="w-full resize-none rounded-control bg-chrome p-2.5 font-mono text-meta text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus"
          />
        </div>
        {dirty && (
          <div className="flex items-center justify-end gap-2 bg-fg/[0.02] px-4 py-2.5">
            <Button
              variant="ghost"
              size="md"
              onClick={() => {
                setBinaryPath(provider.binaryPath);
                setLaunchArgs(provider.launchArgs);
                setHomePath(provider.homePath ?? "");
                setShadowHomePath(provider.shadowHomePath ?? "");
                setAuthMethod(initialAuthMethod);
                setEnvText(initialEnvText);
              }}
            >
              Discard
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={busy}
              onClick={() => {
                const parsedEnv = parseEnvLines(envText);
                void run({
                  binaryPath,
                  launchArgs,
                  homePath: homePath.trim() || null,
                  shadowHomePath: shadowHomePath.trim() || null,
                  ...(provider.kind === "antigravity" ? { authMethod } : {}),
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
  const { loading, providers, refreshProviders, refreshWorkspace } = useWorkspace();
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
    <>
      <SettingsGroup
        title="Installed harnesses"
        action={
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setAddOpen(true)}>
              <Icon icon={PlusIcon} />
              Add account
            </Button>
            <Button variant="ghost" size="sm" disabled={refreshing} onClick={() => void refresh()}>
              <Icon icon={RefreshIcon} className={cn(refreshing && "animate-spin")} />
              Refresh all
            </Button>
          </div>
        }
      >
        <Skeleton loading={isInitialLoading} id="settings-providers" label="Loading providers">
          {isInitialLoading ? (
            <ProvidersListSkeleton />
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
        </Skeleton>
      </SettingsGroup>

      {active !== null && (
        <div key={active.id} className="space-y-8">
          <ProviderRuntime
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
    </>
  );
}
