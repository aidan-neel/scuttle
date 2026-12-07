import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { refreshCloudAccount, useCloudAccount } from "@/lib/cloudAccount.ts";
import { CloudAccountGroup } from "./CloudAccountGroup.tsx";
import { CloudEnvironments } from "./CloudEnvironments.tsx";
import { CloudMetricsGroup } from "./CloudMetricsGroup.tsx";
import { CloudPrivacyPolicy } from "./CloudPrivacyPolicy.tsx";
import { CloudSyncGroup } from "./CloudSyncGroup.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

function CloudSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-body text-fg">Account</div>
          <div className="mt-0.5 text-label text-fg-muted">
            Checking your Scuttle Connect account
          </div>
        </div>
        <span skullet-block="" className="h-7 w-32 shrink-0 rounded-control" />
      </div>
    </div>
  );
}

function CloudUnavailable({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: () => void;
}) {
  return (
    <>
      <SettingsGroup title="Account" anchor={settingsGroupAnchor("cloud", "account")}>
        <SettingsRow
          title="Scuttle Connect is unavailable"
          description={message}
          control={
            <Button variant="ghost" size="sm" onClick={onRetry}>
              <Icon icon={RefreshIcon} />
              Retry
            </Button>
          }
        />
      </SettingsGroup>
      <SettingsGroup title="Privacy">
        <CloudPrivacyPolicy />
      </SettingsGroup>
    </>
  );
}

export function CloudSection() {
  const load = useCloudAccount();

  if (load.kind === "failed") {
    return <CloudUnavailable message={load.message} onRetry={() => void refreshCloudAccount()} />;
  }

  if (load.kind === "loading") {
    return (
      <SettingsGroup title="Account">
        <Skeleton loading id="settings-cloud-status" label="Loading Scuttle Connect settings">
          <CloudSkeleton />
        </Skeleton>
      </SettingsGroup>
    );
  }

  const { status } = load;
  const accountKey =
    status.account.kind === "signed-in"
      ? `${status.cloudUrl}:${status.account.user.id}`
      : "signed-out";

  return (
    <>
      <CloudAccountGroup status={status} />
      <CloudSyncGroup status={status} />
      <CloudEnvironments key={accountKey} status={status} />
      <CloudMetricsGroup status={status} />
    </>
  );
}
