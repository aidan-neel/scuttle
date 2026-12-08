import { Skeleton } from "skullet/react";
import { refreshCloudAccount, useCloudAccount } from "@/lib/cloudAccount.ts";
import { CloudAccountGroup } from "./CloudAccountGroup.tsx";
import { CloudDangerZone } from "./CloudDangerZone.tsx";
import { CloudUnavailableRow } from "./CloudFeedback.tsx";
import { CloudMetricsGroup, PrivacyPolicyLink } from "./CloudMetricsGroup.tsx";
import { CloudProjectsGroup } from "./CloudProjectsGroup.tsx";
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

function CloudUnavailable({ message }: { readonly message: string }) {
  return (
    <>
      <SettingsGroup title="Account" anchor={settingsGroupAnchor("cloud", "account")}>
        <CloudUnavailableRow message={message} onRetry={() => void refreshCloudAccount()} />
      </SettingsGroup>
      <SettingsGroup title="Privacy">
        <SettingsRow
          title="How Scuttle handles your data"
          description="Read what Scuttle and Scuttle Connect collect, keep, and never send."
          control={<PrivacyPolicyLink />}
        />
      </SettingsGroup>
    </>
  );
}

export function CloudSection() {
  const load = useCloudAccount();

  if (load.kind === "failed") return <CloudUnavailable message={load.message} />;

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

  return (
    <>
      <CloudAccountGroup status={status} />
      <CloudSyncGroup status={status} />
      <CloudProjectsGroup anchor={settingsGroupAnchor("cloud", "projects")} />
      <CloudMetricsGroup status={status} />
      {status.account.kind === "signed-in" && (
        <div className="pt-6">
          <CloudDangerZone />
        </div>
      )}
    </>
  );
}
