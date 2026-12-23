import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  Dots as DotsIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
  TrashTwo as TrashTwoIcon,
} from "@mynaui/icons-react";
import { createScuttleUpdateApi, describeApiError } from "@scuttle/client-runtime";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { CopyCodeButton } from "@/components/account/CopyCodeButton.tsx";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { buttonClass } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuPopup,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { refreshFleetUpdates } from "@/lib/fleetUpdateStore.ts";
import { cn } from "@/lib/utils";
import { useActiveWorkspace, useWorkspaceActions, useWorkspaceTarget } from "@/lib/workspace.tsx";
import { ModelList } from "./ModelList.tsx";
import { ProviderAdvancedSettings } from "./ProviderAdvancedSettings.tsx";
import { ProviderSignInRows } from "./ProviderSignInRows.tsx";

const updateApi = createScuttleUpdateApi();

export const isRemovableProviderInstance = (provider: ProviderSnapshot): boolean =>
  provider.isBuiltIn === false || provider.id !== provider.kind;

interface UpdateNote {
  readonly tone: "ok" | "error";
  readonly text: string;
}

type Activity = "idle" | "checking" | "updating";

export function ProviderDetail({
  provider,
  onDeleted,
}: {
  readonly provider: ProviderSnapshot;
  readonly onDeleted: () => Promise<void>;
}) {
  const { api } = useActiveWorkspace();
  const { updateProvider, refreshWorkspace } = useWorkspaceActions();
  const [activity, setActivity] = useState<Activity>("idle");
  const [updateNote, setUpdateNote] = useState<UpdateNote | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const recheck = () => {
    setUpdateNote(null);
    setActivity("checking");
    void updateProvider(provider.id, {}).finally(() => setActivity("idle"));
  };

  const update = async () => {
    setActivity("updating");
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
      setActivity("idle");
    }
  };

  return (
    <div className="pb-4">
      <header className="flex h-16 items-center gap-3 pr-3 pl-4">
        <BrandLogo brand={provider.kind} className="size-6 shrink-0" />
        <h2 className="min-w-0 truncate text-title font-medium text-fg">{provider.name}</h2>
        {isRemovableProviderInstance(provider) && (
          <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
            Isolated
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {activity !== "idle" && (
            <DotSpinner
              variant="working"
              label={`${activity === "updating" ? "Updating" : "Checking"} ${provider.name}`}
            />
          )}
          <ProviderMenu
            provider={provider}
            busy={activity !== "idle"}
            onRecheck={recheck}
            onUpdate={() => void update()}
            onDelete={() => setConfirmDeleteOpen(true)}
          />
        </div>
      </header>

      {updateNote !== null && <UpdateNoteRow note={updateNote} />}
      <ProviderSignInRows provider={provider} />
      {provider.version !== undefined && (
        <FactRow label="Version">
          <span className="tabular-nums">{provider.version}</span>
        </FactRow>
      )}
      {provider.homePath !== undefined && provider.homePath !== "" && (
        <FactRow label="Home folder">
          <code className="min-w-0 truncate font-mono text-label" title={provider.homePath}>
            {provider.homePath}
          </code>
          <CopyCodeButton code={provider.homePath} label="Copy home folder" />
        </FactRow>
      )}

      <ModelList provider={provider} />
      <ProviderAdvancedSettings key={provider.authMethod ?? "default"} provider={provider} />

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
    </div>
  );
}

function ProviderMenu({
  provider,
  busy,
  onRecheck,
  onUpdate,
  onDelete,
}: {
  readonly provider: ProviderSnapshot;
  readonly busy: boolean;
  readonly onRecheck: () => void;
  readonly onUpdate: () => void;
  readonly onDelete: () => void;
}) {
  const isRemote = useWorkspaceTarget().kind === "remote";
  const canSelfUpdate =
    !isRemote && provider.kind !== "antigravity" && provider.status !== "unavailable";

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        disabled={busy}
        aria-label={`${provider.name} actions`}
        title="More actions"
        className={buttonClass("ghost", "icon", "data-popup-open:bg-(--wash)")}
      >
        <Icon icon={DotsIcon} />
      </Menu.Trigger>
      <MenuPopup label={`${provider.name} actions`} align="end">
        <Menu.Item className={MENU_ITEM_CLASS} onClick={onRecheck}>
          <Icon icon={RefreshIcon} className="text-fg-muted" />
          Re-check
        </Menu.Item>
        {canSelfUpdate && (
          <Menu.Item className={MENU_ITEM_CLASS} onClick={onUpdate}>
            <Icon icon={DownloadIcon} className="text-fg-muted" />
            Update CLI
          </Menu.Item>
        )}
        {isRemovableProviderInstance(provider) && (
          <>
            <MenuSeparator />
            <Menu.Item className={MENU_ITEM_DANGER_CLASS} onClick={onDelete}>
              <Icon icon={TrashTwoIcon} />
              Delete account
            </Menu.Item>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}

function UpdateNoteRow({ note }: { readonly note: UpdateNote }) {
  return (
    <div
      role={note.tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-center gap-2 px-4 pb-2 text-label wrap-anywhere",
        note.tone === "error" ? "text-danger" : "text-success",
      )}
    >
      {note.tone === "ok" && (
        <Icon icon={CheckIcon} className="size-4 shrink-0 motion-safe:animate-check-pop" />
      )}
      {note.text}
    </div>
  );
}

function FactRow({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex h-9 items-center justify-between gap-4 px-4 text-body text-fg">
      <span className="shrink-0 text-fg-muted">{label}</span>
      <span className="flex min-w-0 items-center gap-2">{children}</span>
    </div>
  );
}
