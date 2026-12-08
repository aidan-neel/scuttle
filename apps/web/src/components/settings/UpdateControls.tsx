import {
  ExternalLink as ExternalLinkIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { ScuttleUpdateView } from "@/lib/appUpdate.ts";
import { UpdateStatusBadge } from "./ProviderUpdatesGroup.tsx";

export function UpdateRowTitle({
  name,
  version,
  tag,
}: {
  readonly name: string;
  readonly version: string;
  readonly tag: string | undefined;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span>{name}</span>
      <span className="font-mono text-meta text-fg-muted">v{version}</span>
      {tag !== undefined && (
        <span className="rounded-chip bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted">
          {tag}
        </span>
      )}
    </span>
  );
}

function Working({ label, text }: { readonly label: string; readonly text: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-label text-fg-secondary tabular-nums">
      <DotSpinner variant="working" label={label} />
      {text}
    </span>
  );
}

export const downloadingLabel = (view: Extract<ScuttleUpdateView, { kind: "downloading" }>) => {
  const target = view.version === undefined ? "update" : `v${view.version}`;
  return view.progress === undefined
    ? `Downloading ${target}…`
    : `Downloading ${target}… ${view.progress}%`;
};

const installLabel = (view: Extract<ScuttleUpdateView, { kind: "install" }>) => {
  if (view.version === undefined) return "Update now";

  return view.switchesTrack ? `Switch to v${view.version}` : `Update to v${view.version}`;
};

export function ScuttleUpdateControl({
  view,
  busy,
  onCheck,
  onInstall,
  onSelfUpdate,
}: {
  readonly view: ScuttleUpdateView;
  readonly busy: boolean;
  readonly onCheck: () => void;
  readonly onInstall: () => void;
  readonly onSelfUpdate: () => void;
}) {
  switch (view.kind) {
    case "checking":
      return <Working label="Checking for updates" text="Checking…" />;
    case "install":
      return (
        <Button variant="primary" size="sm" disabled={busy} onClick={onInstall}>
          <Icon icon={DownloadIcon} />
          {installLabel(view)}
        </Button>
      );
    case "blocked":
      return (
        <>
          <UpdateStatusBadge
            tone="accent"
            label={view.version ? `v${view.version} available` : "Update available"}
          />
          <Button variant="secondary" size="sm" disabled={busy} onClick={onCheck}>
            <Icon icon={RefreshIcon} />
            Check again
          </Button>
        </>
      );
    case "downloading":
      return <Working label="Downloading update" text={downloadingLabel(view)} />;
    case "restart":
      return (
        <Button variant="primary" size="sm" disabled={busy} onClick={onInstall}>
          <Icon icon={RefreshIcon} />
          Restart to update
        </Button>
      );
    case "restarting":
      return <Working label="Restarting Scuttle" text="Restarting…" />;
    case "reload":
      return (
        <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
          <Icon icon={RefreshIcon} />
          Reload to update
        </Button>
      );
    case "self-update":
      return busy ? (
        <Working label="Updating Scuttle" text="Updating…" />
      ) : (
        <Button variant="primary" size="sm" onClick={onSelfUpdate}>
          <Icon icon={DownloadIcon} />
          Update Scuttle
        </Button>
      );
    case "manual": {
      const { releaseUrl, version } = view;
      return releaseUrl === undefined ? (
        <UpdateStatusBadge
          tone="accent"
          label={version ? `v${version} available` : "Update available"}
        />
      ) : (
        <Button variant="primary" size="sm" onClick={() => openExternalUrl(releaseUrl)}>
          {version ? `Download v${version}` : "Download update"}
          <Icon icon={ExternalLinkIcon} />
        </Button>
      );
    }
    case "error":
      return (
        <Button variant="secondary" size="sm" disabled={busy} onClick={onCheck}>
          <Icon icon={RefreshIcon} />
          Retry
        </Button>
      );
    case "up-to-date":
      return (
        <>
          <UpdateStatusBadge tone="ok" label="Up to date" />
          <Button variant="secondary" size="sm" disabled={busy} onClick={onCheck}>
            Check for updates
          </Button>
        </>
      );
  }
}

export function UpdateProgressBar({ progress }: { readonly progress: number }) {
  return (
    <div
      role="progressbar"
      aria-label="Update download progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress}
      className="h-1 w-full overflow-hidden rounded-full bg-fg/10"
    >
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-200"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}
