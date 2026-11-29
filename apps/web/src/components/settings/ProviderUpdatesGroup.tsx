import {
  ExternalLink as ExternalLinkIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
  Check as CheckIcon,
} from "@mynaui/icons-react";
import type { ProviderUpdateStatus } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { Skeleton } from "skullet/react";
import { ProviderMarkLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { SettingsGroup } from "./primitives.tsx";
import { ProviderUpdatesSkeleton } from "./SettingsSkeletons.tsx";

export type UpdateBadgeTone = "ok" | "accent" | "warn" | "danger" | "muted";

export function UpdateStatusBadge({
  tone,
  label,
}: {
  readonly tone: UpdateBadgeTone;
  readonly label: string;
}) {
  const classes: Record<UpdateBadgeTone, string> = {
    ok: "bg-success/15 text-success",
    accent: "bg-primary/16 text-input",
    warn: "bg-warning/15 text-warning",
    danger: "bg-danger/15 text-danger",
    muted: "bg-fg/[0.06] text-fg-muted",
  };
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-chip px-2 py-0.5 text-meta font-medium",
        classes[tone],
      )}
    >
      {tone === "ok" && <Icon icon={CheckIcon} className="size-[0.8125rem]" />}
      {label}
    </span>
  );
}

export interface ProviderUpdateFeedback {
  readonly tone: "ok" | "error";
  readonly text: string;
}

const versionLabel = (entry: ProviderUpdateStatus): string | null => {
  if (entry.currentVersion === undefined) {
    return entry.latestVersion === undefined ? null : `latest v${entry.latestVersion}`;
  }
  const pending = entry.status === "available" || entry.status === "updating";
  return pending &&
    entry.latestVersion !== undefined &&
    entry.latestVersion !== entry.currentVersion
    ? `v${entry.currentVersion} → v${entry.latestVersion}`
    : `v${entry.currentVersion}`;
};

type DetailLine = {
  readonly tone: "ok" | "error" | "muted";
  readonly text: string;
  readonly mono: boolean;
};

const detailLine = (
  entry: ProviderUpdateStatus,
  feedback: ProviderUpdateFeedback | undefined,
): DetailLine | null => {
  if (feedback !== undefined) return { tone: feedback.tone, text: feedback.text, mono: false };
  switch (entry.status) {
    case "error":
      if (entry.message) return { tone: "error", text: entry.message, mono: false };
      return entry.updateCommand ? { tone: "muted", text: entry.updateCommand, mono: true } : null;
    case "not-installed":
    case "manual":
    case "unknown":
      if (entry.updateCommand) return { tone: "muted", text: entry.updateCommand, mono: true };
      return entry.message ? { tone: "muted", text: entry.message, mono: false } : null;
    case "up-to-date":
    case "available":
    case "updating":
      return null;
  }
};

const STATUS_TEXT: Partial<Record<ProviderUpdateStatus["status"], string>> = {
  available: "Update available",
  "not-installed": "Not installed",
  manual: "Manual",
  unknown: "Unknown",
  error: "Check failed",
};

function StatusText({
  children,
  tone = "muted",
}: {
  readonly children: ReactNode;
  readonly tone?: "muted" | "danger";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 px-1 text-label whitespace-nowrap",
        tone === "danger" ? "text-danger" : "text-fg-muted",
      )}
    >
      {children}
    </span>
  );
}

function ProviderUpdateAction({
  entry,
  busy,
  updating,
  onUpdate,
  onOpenExternal,
}: {
  readonly entry: ProviderUpdateStatus;
  readonly busy: boolean;
  readonly updating: boolean;
  readonly onUpdate: () => void;
  readonly onOpenExternal: (url: string) => void;
}) {
  const available = entry.status === "available";
  const selfUpdate =
    updating || (entry.canSelfUpdate && (available || entry.status === "up-to-date"));
  const website =
    !selfUpdate && entry.releaseUrl !== undefined && entry.status !== "up-to-date"
      ? entry.releaseUrl
      : null;
  return (
    <>
      {updating || (available && entry.canSelfUpdate) ? null : entry.status === "up-to-date" ? (
        <StatusText>
          <Icon icon={CheckIcon} className="size-[0.8125rem] text-success" />
          Up to date
        </StatusText>
      ) : (
        <StatusText tone={entry.status === "error" ? "danger" : "muted"}>
          {STATUS_TEXT[entry.status]}
        </StatusText>
      )}
      {selfUpdate && (
        <Button
          variant={updating ? "secondary" : available ? "primary" : "ghost"}
          size="sm"
          disabled={updating || busy}
          onClick={onUpdate}
        >
          {updating ? (
            <DotSpinner variant="working" label={`Updating ${entry.providerName}`} />
          ) : (
            available && <Icon icon={DownloadIcon} />
          )}
          {updating ? "Updating…" : available ? "Update" : "Reinstall"}
        </Button>
      )}
      {website !== null && (
        <Button variant="ghost" size="sm" onClick={() => onOpenExternal(website)}>
          Website
          <Icon icon={ExternalLinkIcon} />
        </Button>
      )}
    </>
  );
}

export function ProviderUpdatesGroup({
  providers,
  loading,
  checkingIds,
  updatingIds,
  messages,
  onCheckProvider,
  onUpdateProvider,
  onOpenExternal,
}: {
  readonly providers: ReadonlyArray<ProviderUpdateStatus> | null;
  readonly loading: boolean;
  readonly checkingIds: ReadonlySet<string>;
  readonly updatingIds: ReadonlySet<string>;
  readonly messages: Readonly<Record<string, ProviderUpdateFeedback>>;
  readonly onCheckProvider: (providerId: string) => void;
  readonly onUpdateProvider: (providerId: string) => void;
  readonly onOpenExternal: (url: string) => void;
}) {
  return (
    <SettingsGroup title="Providers">
      <Skeleton
        loading={loading && providers === null}
        id="settings-provider-updates"
        label="Checking provider versions"
      >
        {loading && providers === null ? (
          <ProviderUpdatesSkeleton />
        ) : providers !== null && providers.length === 0 ? (
          <div className="px-4 py-5 text-label text-fg-muted">No providers configured.</div>
        ) : (
          <div className="divide-y divide-line">
            {providers?.map((entry) => {
              const isChecking = checkingIds.has(entry.providerId);
              const isUpdating = updatingIds.has(entry.providerId) || entry.status === "updating";
              const version = versionLabel(entry);
              const detail = detailLine(entry, messages[entry.providerId]);

              return (
                <div key={entry.providerId} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex size-7 shrink-0 items-center justify-center rounded-chip bg-fg/[0.06] shadow-[inset_0_0_0_1px_var(--color-edge)]">
                    <ProviderMarkLogo
                      kind={entry.providerKind}
                      {...(entry.acpAgentId ? { acpAgentId: entry.acpAgentId } : {})}
                      name={entry.providerName}
                      className="size-[1.1875rem]"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                      <span className="max-w-full truncate text-body font-medium text-fg">
                        {entry.providerName}
                      </span>
                      {version !== null && (
                        <span className="shrink-0 font-mono text-meta whitespace-nowrap text-fg-muted">
                          {version}
                        </span>
                      )}
                    </div>
                    {detail !== null && (
                      <p
                        className={cn(
                          "mt-0.5 truncate text-label",
                          detail.mono && "font-mono text-meta",
                          detail.tone === "error"
                            ? "text-danger"
                            : detail.tone === "ok"
                              ? "text-success"
                              : "text-fg-muted",
                        )}
                      >
                        {detail.text}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <ProviderUpdateAction
                      entry={entry}
                      busy={isChecking || isUpdating}
                      updating={isUpdating}
                      onUpdate={() => onUpdateProvider(entry.providerId)}
                      onOpenExternal={onOpenExternal}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Check ${entry.providerName} for updates`}
                      disabled={isChecking || isUpdating}
                      onClick={() => onCheckProvider(entry.providerId)}
                    >
                      <Icon icon={RefreshIcon} className={cn(isChecking && "animate-spin")} />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Skeleton>
    </SettingsGroup>
  );
}
