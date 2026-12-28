import {
  ExternalLink as ExternalLinkIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
  Check as CheckIcon,
} from "@mynaui/icons-react";
import type { ProviderAutoUpdate, ProviderUpdateStatus } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { Skeleton } from "skullet/react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { SettingsGroup, SwitchRow } from "./primitives.tsx";
import { ProviderUpdatesSkeleton } from "./SettingsSkeletons.tsx";

type UpdateBadgeTone = "ok" | "accent" | "warn" | "danger" | "muted";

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

export type ProviderUpdateFeedback =
  | { readonly tone: "ok"; readonly text: string }
  | { readonly tone: "error"; readonly operation: "check" | "update"; readonly text: string };

function ProviderVersion({ entry }: { readonly entry: ProviderUpdateStatus }) {
  const current = entry.currentVersion;
  const next = entry.latestVersion;
  const pending = entry.status === "available" || entry.status === "updating";
  if (!current && !next) return null;
  return (
    <span className="font-mono text-meta wrap-anywhere text-fg-muted">
      {current && <>v{current}</>}
      {next && (!current || (pending && next !== current)) && (
        <>
          {current ? " → " : "Latest "}
          <span className="text-fg">v{next}</span>
        </>
      )}
    </span>
  );
}

type DetailLine = {
  readonly tone: "ok" | "error" | "muted";
  readonly text: string;
  readonly mono: boolean;
};

const detailLine = (
  entry: ProviderUpdateStatus,
  feedback: ProviderUpdateFeedback | undefined,
): DetailLine | null => {
  if (feedback?.tone === "ok" && entry.status === "up-to-date") return null;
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
};

function StatusText({ children }: { readonly children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 px-1 text-label whitespace-nowrap text-fg-muted">
      {children}
    </span>
  );
}

function ProviderUpdateAction({
  entry,
  checking,
  updating,
  feedback,
  onCheck,
  onUpdate,
}: {
  readonly entry: ProviderUpdateStatus;
  readonly checking: boolean;
  readonly updating: boolean;
  readonly feedback: ProviderUpdateFeedback | undefined;
  readonly onCheck: () => void;
  readonly onUpdate: () => void;
}) {
  const available = entry.status === "available";
  const current = entry.status === "up-to-date";
  const website = entry.releaseUrl;
  const failed = feedback?.tone === "error";
  const retryCheck = (failed && feedback.operation === "check") || entry.status === "error";
  const success = current && feedback?.tone === "ok";
  if (updating || checking) {
    const action = updating ? "Updating" : "Checking";
    return (
      <StatusText>
        <DotSpinner variant="working" label={`${action} ${entry.providerName}`} />
        {action}…
      </StatusText>
    );
  }
  if (retryCheck)
    return (
      <Button variant="secondary" size="sm" onClick={onCheck}>
        <Icon icon={RefreshIcon} />
        Retry check
      </Button>
    );
  if (entry.canSelfUpdate && (available || current)) {
    return (
      <>
        {current && !failed && (
          <StatusText>
            <Icon
              icon={CheckIcon}
              className={cn("size-3.5 text-success", success && "motion-safe:animate-check-pop")}
            />
            {success ? "Updated" : "Up to date"}
          </StatusText>
        )}
        {current && !failed ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Reinstall ${entry.providerName}`}
            onClick={onUpdate}
          >
            <Icon icon={DownloadIcon} />
          </Button>
        ) : (
          <Button variant={failed ? "secondary" : "primary"} size="sm" onClick={onUpdate}>
            <Icon icon={failed ? RefreshIcon : DownloadIcon} />
            {failed ? "Retry update" : "Update"}
          </Button>
        )}
      </>
    );
  }
  return (
    <>
      {current ? (
        <StatusText>
          <Icon icon={CheckIcon} className="size-3.5 text-success" />
          Up to date
        </StatusText>
      ) : (
        <StatusText>{STATUS_TEXT[entry.status]}</StatusText>
      )}
      {!current && website && (
        <Button variant="ghost" size="sm" onClick={() => openExternalUrl(website)}>
          Website
          <Icon icon={ExternalLinkIcon} />
        </Button>
      )}
    </>
  );
}

export function ProviderUpdatesGroup({
  providers,
  autoUpdate,
  savingAutoUpdate,
  onAutoUpdateChange,
  loading,
  checkingIds,
  updatingIds,
  messages,
  onCheckProvider,
  onUpdateProvider,
}: {
  readonly providers: ReadonlyArray<ProviderUpdateStatus> | null;
  readonly autoUpdate: ProviderAutoUpdate | undefined;
  readonly savingAutoUpdate: boolean;
  readonly onAutoUpdateChange: (enabled: boolean) => void;
  readonly loading: boolean;
  readonly checkingIds: ReadonlySet<string>;
  readonly updatingIds: ReadonlySet<string>;
  readonly messages: Readonly<Record<string, ProviderUpdateFeedback>>;
  readonly onCheckProvider: (providerId: string) => void;
  readonly onUpdateProvider: (providerId: string) => void;
}) {
  return (
    <SettingsGroup title="Providers">
      {autoUpdate !== undefined && (
        <SwitchRow
          title="Update provider CLIs automatically"
          description={
            autoUpdate === "blocked"
              ? "Automatic updates are turned off for this Scuttle, by SCUTTLE_AUTO_UPDATE or because it's a development build."
              : "Checks every 30 minutes, and updates enabled providers when no turn is running."
          }
          checked={autoUpdate === "on"}
          disabled={savingAutoUpdate || autoUpdate === "blocked"}
          onCheckedChange={onAutoUpdateChange}
        />
      )}
      {loading && providers === null ? (
        <Skeleton loading id="settings-provider-updates" label="Checking provider versions">
          <ProviderUpdatesSkeleton />
        </Skeleton>
      ) : providers !== null && providers.length === 0 ? (
        <div className="px-4 py-5 text-label text-fg-muted">No providers configured.</div>
      ) : (
        <div>
          {providers?.map((entry) => {
            const isChecking = loading || checkingIds.has(entry.providerId);
            const isUpdating = updatingIds.has(entry.providerId) || entry.status === "updating";
            const feedback = messages[entry.providerId];
            const detail = isChecking || isUpdating ? null : detailLine(entry, feedback);

            return (
              <div
                key={entry.providerId}
                className={cn(
                  "flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 motion-safe:transition-colors motion-safe:duration-200",
                  isUpdating && "bg-primary/8",
                )}
              >
                <div className="flex size-7 shrink-0 items-center justify-center rounded-chip bg-fg/[0.06] shadow-[inset_0_0_0_1px_var(--color-edge)]">
                  <BrandLogo brand={entry.providerKind} className="size-[1.1875rem]" />
                </div>
                <div className="min-w-0 flex-[1_1_9rem]">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <span className="max-w-full truncate text-body font-medium text-fg">
                      {entry.providerName}
                    </span>
                    <ProviderVersion entry={entry} />
                  </div>
                </div>
                <div aria-live="polite" className="ml-auto flex shrink-0 items-center gap-1.5">
                  <ProviderUpdateAction
                    entry={entry}
                    checking={isChecking}
                    feedback={feedback}
                    onCheck={() => onCheckProvider(entry.providerId)}
                    updating={isUpdating}
                    onUpdate={() => onUpdateProvider(entry.providerId)}
                  />
                  {entry.status !== "error" &&
                    !(feedback?.tone === "error" && feedback.operation === "check") && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="group"
                        aria-label={`Check ${entry.providerName} for updates`}
                        disabled={isChecking || isUpdating}
                        onClick={() => onCheckProvider(entry.providerId)}
                      >
                        <Icon
                          icon={RefreshIcon}
                          className="motion-safe:transition-transform motion-safe:group-hover:rotate-45"
                        />
                      </Button>
                    )}
                </div>
                {detail && (
                  <p
                    role={detail.tone === "error" ? "alert" : "status"}
                    className={cn(
                      "w-full pl-10 text-label wrap-anywhere select-text",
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
            );
          })}
        </div>
      )}
    </SettingsGroup>
  );
}
