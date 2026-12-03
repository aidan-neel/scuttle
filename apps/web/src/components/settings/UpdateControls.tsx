import {
  ExternalLink as ExternalLinkIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import type { DesktopUpdateState, UpdateOverview } from "@scuttle/contracts";
import { Skeleton } from "skullet/react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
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

export function DesktopUpdateControl({
  status,
  progress,
  latestVersion,
  releaseUrl,
  canDownload,
  busy,
  onApply,
  onDownload,
}: {
  readonly status: DesktopUpdateState["status"] | UpdateOverview["desktop"]["status"];
  readonly progress: number | undefined;
  readonly latestVersion: string | undefined;
  readonly releaseUrl: string | undefined;
  readonly canDownload: boolean;
  readonly busy: boolean;
  readonly onApply: () => void;
  readonly onDownload: () => void;
}) {
  switch (status) {
    case "ready":
      return (
        <Button variant="primary" size="sm" disabled={busy} onClick={onApply}>
          <Icon icon={DownloadIcon} />
          Restart to update
        </Button>
      );
    case "downloading":
      return (
        <span className="inline-flex items-center gap-2 text-label text-fg-secondary">
          <DotSpinner variant="working" label="Downloading desktop update" />
          {progress !== undefined ? `Downloading ${progress}%` : "Downloading…"}
        </span>
      );
    case "available":
      return (
        <>
          {latestVersion && <UpdateStatusBadge tone="accent" label={`v${latestVersion}`} />}
          {canDownload ? (
            <Button variant="primary" size="sm" disabled={busy} onClick={onDownload}>
              <Icon icon={DownloadIcon} />
              Download update
            </Button>
          ) : releaseUrl ? (
            <Button variant="secondary" size="sm" onClick={() => openExternalUrl(releaseUrl)}>
              Download release
              <Icon icon={ExternalLinkIcon} />
            </Button>
          ) : null}
        </>
      );
    case "error":
      return <UpdateStatusBadge tone="danger" label="Check failed" />;
    case "checking":
      return (
        <span className="inline-flex items-center gap-2 text-label text-fg-muted">
          <DotSpinner variant="working" label="Checking desktop updates" />
          Checking…
        </span>
      );
    default:
      return <UpdateStatusBadge tone="ok" label="Up to date" />;
  }
}

export function WebUpdateControl({
  status,
  loading,
  busy,
  onApply,
}: {
  readonly status: UpdateOverview["web"] | undefined;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onApply: () => void;
}) {
  if (status?.status === "reload-required") {
    return (
      <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
        <Icon icon={RefreshIcon} />
        Reload web app
      </Button>
    );
  }

  if (status?.status === "available") {
    const { commitsBehind, latestVersion, releaseUrl } = status;
    return (
      <>
        {commitsBehind !== undefined && commitsBehind > 0 ? (
          <UpdateStatusBadge tone="accent" label={`${commitsBehind} behind`} />
        ) : latestVersion ? (
          <UpdateStatusBadge tone="accent" label={`v${latestVersion}`} />
        ) : null}
        {status.canSelfUpdate ? (
          <Button variant="primary" size="sm" disabled={busy} onClick={onApply}>
            {busy ? (
              <DotSpinner variant="working" label="Updating web app" />
            ) : (
              <Icon icon={DownloadIcon} />
            )}
            {busy ? "Updating…" : "Update web app"}
          </Button>
        ) : releaseUrl ? (
          <Button variant="secondary" size="sm" onClick={() => openExternalUrl(releaseUrl)}>
            View release
            <Icon icon={ExternalLinkIcon} />
          </Button>
        ) : null}
      </>
    );
  }

  if (loading && !status) {
    return (
      <Skeleton loading label="Checking web app">
        <span skullet-own="" hidden />
        <UpdateStatusBadge tone="ok" label="Up to date" />
      </Skeleton>
    );
  }

  return <UpdateStatusBadge tone="ok" label="Up to date" />;
}
