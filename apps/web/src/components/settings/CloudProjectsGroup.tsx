import {
  Plus as PlusIcon,
  Refresh as RefreshIcon,
  TrashTwo as TrashTwoIcon,
} from "@mynaui/icons-react";
import { describeApiError, type ScuttleCloudApi } from "@scuttle/client-runtime";
import { type CloudProjectEntry, parseRepoInput } from "@scuttle/contracts";
import { useState } from "react";
import type { Feedback } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { useCloudAccount } from "@/lib/cloudAccount.ts";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow, CloudUnavailableRow } from "./CloudFeedback.tsx";
import { type CloudProjectsLoad, repoLabel, useCloudProjects } from "./cloudProjects.ts";
import { SettingsGroup, SettingsRow, StatusPill, TextField } from "./primitives.tsx";

type Act = (work: (api: ScuttleCloudApi) => Promise<string>, fallback: string) => Promise<boolean>;

function InstallForm({
  entry,
  act,
  onCancel,
}: {
  readonly entry: Extract<CloudProjectEntry, { status: "available" }>;
  readonly act: Act;
  readonly onCancel: () => void;
}) {
  const [destination, setDestination] = useState(entry.suggestedPath);
  const [busy, setBusy] = useState(false);
  const { name } = entry.project;

  const install = async () => {
    if (busy || destination.trim().length === 0) return;
    setBusy(true);
    const done = await act(async (api) => {
      const result = await api.installCloudProject(entry.project.id, {
        destinationDir: destination.trim(),
      });
      const verb = result.action === "cloned" ? "Cloned" : "Linked";
      return `${verb} ${name} at ${result.project.path}.`;
    }, `Couldn’t install ${name}.`);
    setBusy(false);
    if (done) onCancel();
  };

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-9">
      <TextField
        label={`Folder to clone ${name} into`}
        value={destination}
        onChange={setDestination}
        onEnter={() => void install()}
        placeholder="~/Projects/name"
        className="min-w-48 flex-1 sm:w-auto"
      />
      <Button variant="primary" size="sm" disabled={busy} onClick={() => void install()}>
        {busy && <DotSpinner variant="working" label="Installing" />}
        Install
      </Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function CloudProjectRow({
  entry,
  act,
  onRemove,
}: {
  readonly entry: CloudProjectEntry;
  readonly act: Act;
  readonly onRemove: () => void;
}) {
  const [installing, setInstalling] = useState(false);
  const installed = entry.status === "installed";
  const { name } = entry.project;

  return (
    <div className="px-4 py-3" data-cloud-project={entry.project.id}>
      <div className="flex items-center gap-3">
        <Identicon name={name} size="md" className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-body font-medium text-fg">{name}</span>
            <StatusPill tone={installed ? "success" : "neutral"}>
              {installed ? "Installed" : "Not installed"}
            </StatusPill>
          </div>
          <div className="truncate font-mono text-meta text-fg-muted">
            {installed ? entry.localPath : repoLabel(entry)}
          </div>
        </div>
        {entry.status === "available" && !installing && (
          <Button variant="secondary" size="sm" onClick={() => setInstalling(true)}>
            Install on this machine
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove ${name} from Scuttle Connect`}
          onClick={onRemove}
          className="hover:text-danger"
        >
          <Icon icon={TrashTwoIcon} />
        </Button>
      </div>
      {entry.status === "available" && installing && (
        <InstallForm entry={entry} act={act} onCancel={() => setInstalling(false)} />
      )}
    </div>
  );
}

function AddByUrlRow({ act, onClose }: { readonly act: Act; readonly onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const parsed = url.trim().length === 0 ? null : parseRepoInput(url);

  const add = async () => {
    if (busy || parsed === null || !parsed.ok) return;
    setBusy(true);
    const done = await act(async (api) => {
      const result = await api.addCloudProject({ repoUrl: url.trim(), sync: true });
      return `Added ${result.cloudProject.name} to Scuttle Connect.`;
    }, "Couldn’t add that repository.");
    setBusy(false);
    if (done) onClose();
  };

  return (
    <div className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <TextField
          label="Git repository URL"
          value={url}
          onChange={setUrl}
          onEnter={() => void add()}
          placeholder="https://github.com/owner/repo or owner/repo"
          className="min-w-56 flex-1 sm:w-auto"
        />
        <Button
          variant="primary"
          size="sm"
          disabled={busy || parsed === null || !parsed.ok}
          onClick={() => void add()}
        >
          {busy && <DotSpinner variant="working" label="Adding" />}
          Add
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
      </div>
      {parsed !== null && !parsed.ok && (
        <p className="mt-1.5 text-label text-danger">{parsed.reason}</p>
      )}
    </div>
  );
}

function CatalogRows({
  load,
  act,
  onRetry,
  onRemove,
}: {
  readonly load: CloudProjectsLoad;
  readonly act: Act;
  readonly onRetry: () => void;
  readonly onRemove: (entry: CloudProjectEntry) => void;
}) {
  if (load.kind === "failed")
    return <CloudUnavailableRow message={load.message} onRetry={onRetry} />;
  if (load.kind !== "ready") {
    return <SettingsRow title="Loading cloud projects" description="Checking Scuttle Connect…" />;
  }

  const { view } = load;
  if (view.kind === "unsupported") {
    return <SettingsRow title="Project sync isn’t available yet" description={view.message} />;
  }
  if (view.kind === "signed-out") {
    return <SettingsRow title="Signed out" description="Sign in to sync projects." />;
  }
  if (view.entries.length === 0) {
    return (
      <SettingsRow
        title="No synced projects yet"
        description="Projects with a Git remote sync here, so you can install them on your other machines."
      />
    );
  }

  return view.entries.map((entry) => (
    <CloudProjectRow
      key={entry.project.id}
      entry={entry}
      act={act}
      onRemove={() => onRemove(entry)}
    />
  ));
}

function CloudProjectsCatalog({ anchor }: { readonly anchor: string | undefined }) {
  const { load, refresh, syncNow } = useCloudProjects(true);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [adding, setAdding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [removing, setRemoving] = useState<CloudProjectEntry | null>(null);

  const act: Act = async (work, fallback) => {
    setFeedback(null);
    try {
      const text = await work(await getCloudApi());
      setFeedback({ tone: "ok", text });
      await refresh();
      return true;
    } catch (error) {
      setFeedback({ tone: "error", text: describeApiError(error, fallback) });
      return false;
    }
  };

  const sync = async () => {
    setSyncing(true);
    setFeedback(null);
    await syncNow();
    setSyncing(false);
  };

  return (
    <>
      <SettingsGroup
        title="Cloud projects"
        {...(anchor === undefined ? {} : { anchor })}
        action={
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setAdding(true)} disabled={adding}>
              <Icon icon={PlusIcon} />
              Add by Git URL
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void sync()} disabled={syncing}>
              {syncing ? (
                <DotSpinner variant="loading" label="Syncing" />
              ) : (
                <Icon icon={RefreshIcon} />
              )}
              Sync now
            </Button>
          </div>
        }
      >
        {adding && <AddByUrlRow act={act} onClose={() => setAdding(false)} />}
        <CatalogRows load={load} act={act} onRetry={() => void refresh()} onRemove={setRemoving} />
        <CloudFeedbackRow feedback={feedback} />
      </SettingsGroup>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={`Remove ${removing?.project.name ?? "project"} from Scuttle Connect?`}
        description="Your other machines stop seeing it. Local folders and files stay where they are."
        confirmLabel="Remove from cloud"
        onConfirm={async () => {
          if (removing === null) return;
          const { id, name } = removing.project;
          await act(async (api) => {
            await api.removeCloudProject(id);
            return `Removed ${name} from Scuttle Connect.`;
          }, `Couldn’t remove ${name}.`);
        }}
      />
    </>
  );
}

/** Synced projects for the signed-in account; renders nothing while signed out. */
export function CloudProjectsGroup({ anchor }: { readonly anchor?: string }) {
  const account = useCloudAccount();
  const signedIn = account.kind === "ready" && account.status.account.kind === "signed-in";
  if (!signedIn) return null;

  return <CloudProjectsCatalog anchor={anchor} />;
}
