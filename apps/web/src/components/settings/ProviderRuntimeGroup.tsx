import {
  Check as CheckIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
  TrashTwo as TrashTwoIcon,
} from "@mynaui/icons-react";
import { createScuttleUpdateApi, describeApiError } from "@scuttle/client-runtime";
import type { AntigravityAuthMethod, ProviderSnapshot } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { refreshFleetUpdates } from "@/lib/fleetUpdateStore.ts";
import { cn } from "@/lib/utils";
import { useActiveWorkspace, useWorkspaceActions, useWorkspaceTarget } from "@/lib/workspace.tsx";
import { ANTIGRAVITY_AUTH_OPTIONS } from "./AddProviderInstanceDialog.tsx";
import { formatKeyValueLines, parseKeyValueLines } from "./mcpServersModel.ts";
import {
  providerSummary,
  SettingsGroup,
  SettingsRow,
  StatusDot,
  TextField,
} from "./primitives.tsx";

const updateApi = createScuttleUpdateApi();

export const isRemovableProviderInstance = (provider: ProviderSnapshot): boolean =>
  provider.isBuiltIn === false || provider.id !== provider.kind;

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

export function ProviderRuntimeGroup({
  provider,
  onDeleted,
}: {
  readonly provider: ProviderSnapshot;
  readonly onDeleted: () => Promise<void>;
}) {
  const { api } = useActiveWorkspace();
  const isRemote = useWorkspaceTarget().kind === "remote";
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
    !isRemote && provider.kind !== "antigravity" && provider.status !== "unavailable";
  const signInCoversStatus =
    provider.status === "unauthenticated" || provider.status === "unavailable";
  const removable = isRemovableProviderInstance(provider);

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
          await api.deleteProviderInstance(provider.id);
          await onDeleted();
        }}
      />
    </>
  );
}
