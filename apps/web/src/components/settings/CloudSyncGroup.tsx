import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus } from "@scuttle/contracts";
import { useState } from "react";
import type { Feedback } from "@/components/git/fields.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { setCloudStatus } from "@/lib/cloudAccount.ts";
import { cn } from "@/lib/utils.ts";
import { syncStatusLine } from "./cloudAutoSync.ts";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { SettingsGroup, SwitchRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";
import { useAutoSyncRun } from "./useCloudAutoSync.ts";

function SyncStatusLine({ status }: { readonly status: CloudStatus }) {
  const run = useAutoSyncRun();
  const nowMs = useLiveNow(status.sync.enabled && status.sync.lastSyncedAt !== null);
  const failed = run.phase === "failed" && status.sync.enabled;

  return (
    <span
      role="status"
      className={cn("mt-1 flex items-center gap-1.5", failed ? "text-danger" : "text-fg-muted")}
    >
      {run.phase === "syncing" && status.sync.enabled && (
        <DotSpinner variant="loading" label="Syncing" className="size-[0.6875rem]" />
      )}
      <span className="min-w-0 break-words">{syncStatusLine(status, run, nowMs)}</span>
    </span>
  );
}

export function CloudSyncGroup({ status }: { readonly status: CloudStatus }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const signedIn = status.account.kind === "signed-in";

  const setEnabled = async (enabled: boolean) => {
    setBusy(true);
    setFeedback(null);
    try {
      const api = await getCloudApi();
      setCloudStatus(await api.setSettingsSyncEnabled(enabled));
    } catch (error) {
      setFeedback({
        tone: "error",
        text: describeApiError(error, "Could not change settings sync."),
      });
    }
    setBusy(false);
  };

  return (
    <SettingsGroup title="Settings sync" anchor={settingsGroupAnchor("cloud", "sync")}>
      <SwitchRow
        title="Settings sync"
        description={
          <>
            Theme, fonts, background, composer behavior, notifications, and favorite models sync
            automatically. API keys and other secrets never sync.
            <SyncStatusLine status={status} />
          </>
        }
        checked={signedIn && status.sync.enabled}
        disabled={!signedIn || busy}
        onCheckedChange={(next) => void setEnabled(next)}
      />
      <CloudFeedbackRow feedback={feedback} />
    </SettingsGroup>
  );
}
