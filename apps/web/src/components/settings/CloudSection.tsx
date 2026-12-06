import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { CloudAccountGroup } from "./CloudAccountGroup.tsx";
import { getCloudApi } from "./cloudClient.ts";
import { CloudEnvironments } from "./CloudEnvironments.tsx";
import { CloudMetricsGroup } from "./CloudMetricsGroup.tsx";
import { CloudPrivacyPolicy } from "./CloudPrivacyPolicy.tsx";
import { CloudSyncGroup } from "./CloudSyncGroup.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

type StatusLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly status: CloudStatus }
  | { readonly kind: "failed"; readonly message: string };

const loadStatus = async (): Promise<StatusLoad> => {
  try {
    const api = await getCloudApi();
    return { kind: "ready", status: await api.getStatus() };
  } catch (error) {
    return {
      kind: "failed",
      message: describeApiError(error, "Could not load Scuttle Cloud settings."),
    };
  }
};

function CloudSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      {["Account", "Cloud server"].map((title) => (
        <div key={title} className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-body text-fg">{title}</div>
            <div className="mt-0.5 text-label text-fg-muted">
              Checking your Scuttle Cloud account
            </div>
          </div>
          <span skullet-block="" className="h-7 w-32 shrink-0 rounded-control" />
        </div>
      ))}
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
          title="Scuttle Cloud is unavailable"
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
  const [load, setLoad] = useState<StatusLoad>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    void loadStatus().then((next) => {
      if (active) setLoad(next);
    });
    return () => {
      active = false;
    };
  }, []);

  const refresh = async () => setLoad(await loadStatus());
  const setStatus = (status: CloudStatus) => setLoad({ kind: "ready", status });

  if (load.kind === "failed") {
    return <CloudUnavailable message={load.message} onRetry={() => void refresh()} />;
  }

  if (load.kind === "loading") {
    return (
      <SettingsGroup title="Account">
        <Skeleton loading id="settings-cloud-status" label="Loading Scuttle Cloud settings">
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
      <CloudAccountGroup status={status} onStatus={setStatus} onRefresh={refresh} />
      <CloudSyncGroup status={status} onRefresh={refresh} />
      <CloudEnvironments key={accountKey} status={status} />
      <CloudMetricsGroup status={status} onStatus={setStatus} />
    </>
  );
}
