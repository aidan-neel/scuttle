import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus, SyncSettingsResult } from "@scuttle/contracts";
import { useState } from "react";
import type { Feedback } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getCloudApi } from "./cloudClient.ts";
import { relativeAgo } from "./cloudFormat.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { syncSettingsNow } from "./cloudSync.ts";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

const RESULT_TEXT: Record<SyncSettingsResult["action"], string> = {
  pulled: "Applied settings from Scuttle Cloud.",
  pushed: "Uploaded this machine's settings.",
  unchanged: "Already up to date.",
};

const syncSummary = (sync: CloudStatus["sync"]): string => {
  if (sync.version === null) return "Not synced yet";
  const ago = relativeAgo(sync.lastSyncedAt);

  return ago === null ? `Synced · v${sync.version}` : `Synced · v${sync.version} · ${ago}`;
};

export function CloudSyncGroup({
  status,
  onRefresh,
}: {
  readonly status: CloudStatus;
  readonly onRefresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const { account } = status;
  const signedIn = account.kind === "signed-in";

  const sync = async () => {
    if (account.kind !== "signed-in") return;
    setBusy(true);
    setFeedback(null);
    try {
      const api = await getCloudApi();
      const result = await syncSettingsNow(api, {
        cloudUrl: status.cloudUrl,
        userId: account.user.id,
      });
      setFeedback({ tone: "ok", text: RESULT_TEXT[result.action] });
      await onRefresh();
    } catch (error) {
      setFeedback({ tone: "error", text: describeApiError(error, "Could not sync settings.") });
    }
    setBusy(false);
  };

  return (
    <SettingsGroup title="Settings sync" anchor={settingsGroupAnchor("cloud", "sync")}>
      <SettingsRow
        title={signedIn ? syncSummary(status.sync) : "Settings sync"}
        description={
          signedIn
            ? "Theme, fonts, background, composer behavior, notifications, and favorite models. API keys and other secrets never sync."
            : "Sign in to sync your theme, fonts, and favorite models across devices."
        }
        control={
          <Button disabled={!signedIn || busy} onClick={() => void sync()}>
            <Icon icon={RefreshIcon} />
            {busy ? "Syncing…" : "Sync now"}
          </Button>
        }
      />
      <CloudFeedbackRow feedback={feedback} />
    </SettingsGroup>
  );
}
