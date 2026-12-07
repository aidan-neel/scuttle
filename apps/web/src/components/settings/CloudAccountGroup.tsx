import { Logout as LogoutIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus, CloudUser } from "@scuttle/contracts";
import { useState } from "react";
import {
  AccountAvatar,
  accountDisplayName,
  accountSubtitle,
} from "@/components/account/AccountAvatar.tsx";
import { SignInDialog } from "@/components/account/SignInDialog.tsx";
import type { Feedback } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { refreshCloudAccount, signOutOfCloud } from "@/lib/cloudAccount.ts";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { forgetLastKnownVersion } from "./cloudSync.ts";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

function SignedOutRow({ onSignIn }: { readonly onSignIn: () => void }) {
  return (
    <SettingsRow
      title="Not signed in"
      description="Sign in to Scuttle Connect to sync settings across devices and link remote machines. Everything else stays local."
      control={
        <Button variant="primary" onClick={onSignIn}>
          Sign in
        </Button>
      }
    />
  );
}

function SignedInRows({ user }: { readonly user: CloudUser }) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const signOut = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await signOutOfCloud();
    } catch (error) {
      setFeedback({ tone: "error", text: describeApiError(error, "Could not sign out.") });
    }
    setBusy(false);
  };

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
    <>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <AccountAvatar user={user} />
        <div className="min-w-0 flex-1 basis-40">
          <div className="truncate text-body text-fg">{accountDisplayName(user)}</div>
          <div className="truncate text-label text-fg-muted">{accountSubtitle(user)}</div>
        </div>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void signOut()}>
          <Icon icon={LogoutIcon} />
          Sign out
        </Button>
      </div>
      <SettingsRow
        title="Delete Scuttle Connect account"
        description="Removes your account and synced data from Scuttle Connect. Local data stays."
        control={
          <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(true)}>
            Delete account
          </Button>
        }
      />
      <CloudFeedbackRow feedback={feedback} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete your Scuttle Connect account?"
        description="Scuttle Connect deletes your user record, synced settings, sign-in sessions, and every linked environment. Linked machines stop reporting in. Threads, code, and settings on this machine stay."
        confirmLabel="Delete account"
        onConfirm={deleteAccount}
      />
    </>
  );
}

export function CloudAccountGroup({ status }: { readonly status: CloudStatus }) {
  const [signInOpen, setSignInOpen] = useState(false);

  return (
    <SettingsGroup title="Account" anchor={settingsGroupAnchor("cloud", "account")}>
      {status.account.kind === "signed-in" ? (
        <SignedInRows user={status.account.user} />
      ) : (
        <SignedOutRow onSignIn={() => setSignInOpen(true)} />
      )}
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
    </SettingsGroup>
  );
}
