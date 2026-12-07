import { describeApiError } from "@scuttle/client-runtime";
import { useState } from "react";
import type { Feedback } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { refreshCloudAccount } from "@/lib/cloudAccount.ts";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { forgetLastKnownVersion } from "./cloudSync.ts";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

export function CloudDangerZone() {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const deleteAccount = async () => {
    setFeedback(null);
    try {
      const api = await getCloudApi();
      await api.deleteAccount();
      forgetLastKnownVersion();
      await refreshCloudAccount();
    } catch (error) {
      setFeedback({
        tone: "error",
        text: describeApiError(error, "Could not delete the Scuttle Connect account."),
      });
    }
  };

  return (
    <SettingsGroup
      title="Danger zone"
      anchor={settingsGroupAnchor("cloud", "danger")}
      className="shadow-[var(--shadow-raised),inset_0_0_0_1px_color-mix(in_oklab,var(--color-danger)_22%,transparent)]"
    >
      <SettingsRow
        title="Delete Scuttle Connect account"
        description="Removes your account, synced settings, and linked environments from Scuttle Connect. Threads, code, and settings on this machine stay."
        control={
          <Button
            variant="destructive"
            size="md"
            className="text-[color-mix(in_oklab,var(--color-danger)_78%,var(--color-fg))]"
            onClick={() => setConfirmOpen(true)}
          >
            Delete account
          </Button>
        }
      />
      <CloudFeedbackRow feedback={feedback} />
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Delete your Scuttle Connect account?"
        description="Scuttle Connect deletes your user record, synced settings, sign-in sessions, and every linked environment. Linked machines stop reporting in. Threads, code, and settings on this machine stay."
        confirmLabel="Delete account"
        onConfirm={deleteAccount}
      />
    </SettingsGroup>
  );
}
