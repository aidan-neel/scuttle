import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus } from "@scuttle/contracts";
import { useState } from "react";
import type { Feedback } from "@/components/git/fields.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { setCloudStatus } from "@/lib/cloudAccount.ts";
import { useLiveNow } from "@/lib/liveClock.ts";
import { syncBadge } from "./cloudAutoSync.ts";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { SettingsGroup, SettingsRow, StatusPill } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";
import { useAutoSyncRun } from "./useCloudAutoSync.ts";

function SyncBadge({ status }: { readonly status: CloudStatus }) {
  const run = useAutoSyncRun();
  const nowMs = useLiveNow(status.sync.enabled && status.sync.lastSyncedAt !== null);
  const badge = syncBadge(status, run, nowMs);

  return (
    <span data-sync-state={badge.kind}>
      <StatusPill
        tone={badge.tone}
        leading={
          badge.kind === "syncing" ? (
            <DotSpinner variant="loading" label="Syncing" className="size-[0.6875rem]" />
          ) : undefined
        }
      >
        {badge.label}
      </StatusPill>
    </span>
  );
}

function SyncFailure({ status }: { readonly status: CloudStatus }) {
  const run = useAutoSyncRun();
  if (run.phase !== "failed" || !status.sync.enabled) return null;

  return <span className="mt-1 block break-words text-danger">{run.message}</span>;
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
      <SettingsRow
        title="Sync settings across devices"
        description={
          <>
            {signedIn
              ? "Theme, fonts, background, composer behavior, notifications, favorite models, and projects with a Git remote. Secrets and local paths never sync."
              : "Sign in to keep theme, fonts, favorite models, and projects in step across machines."}
            <SyncFailure status={status} />
          </>
        }
        control={
          <div className="flex items-center gap-3">
            <SyncBadge status={status} />
            <Switch
              checked={signedIn && status.sync.enabled}
              disabled={!signedIn || busy}
              aria-label="Settings sync"
              onCheckedChange={(next) => void setEnabled(next)}
            />
          </div>
        }
      />
      <CloudFeedbackRow feedback={feedback} />
    </SettingsGroup>
  );
}
