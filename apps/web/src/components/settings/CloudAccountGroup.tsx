import { Logout as LogoutIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus, CloudUser } from "@scuttle/contracts";
import { useState } from "react";
import { AccountAvatar, accountDisplayName } from "@/components/account/AccountAvatar.tsx";
import { SignInDialog } from "@/components/account/SignInDialog.tsx";
import type { Feedback } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { signOutOfCloud } from "@/lib/cloudAccount.ts";
import { type AccountEdit, AccountEditDialogs } from "./CloudAccountDialogs.tsx";
import { accountHasPassword, canSetPassword } from "./accountForms.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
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

const passwordSummary = (user: CloudUser): string => {
  if (accountHasPassword(user)) return "••••••••••";
  if (!canSetPassword(user)) return "Add an email first to set a password.";

  return user.provider === "github" ? "Not set. You sign in with GitHub." : "Not set";
};

const signedInWith = (user: CloudUser): string =>
  user.provider === "github" ? `Signed in with GitHub as @${user.login}` : "Signed in with email";

function ProfileHeader({
  user,
  busy,
  onSignOut,
}: {
  readonly user: CloudUser;
  readonly busy: boolean;
  readonly onSignOut: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
      <AccountAvatar user={user} size="lg" />
      <div className="min-w-0 flex-1 basis-40">
        <div className="truncate text-body font-medium text-fg">{accountDisplayName(user)}</div>
        <div className="mt-0.5 truncate text-label text-fg-muted">{signedInWith(user)}</div>
      </div>
      <Button variant="ghost" size="md" className="-mr-2" disabled={busy} onClick={onSignOut}>
        <Icon icon={LogoutIcon} />
        Sign out
      </Button>
    </div>
  );
}

function EditRow({
  title,
  value,
  muted,
  action,
  onEdit,
}: {
  readonly title: string;
  readonly value: string;
  readonly muted?: boolean;
  readonly action: string | null;
  readonly onEdit: () => void;
}) {
  return (
    <SettingsRow
      title={title}
      description={<span className={muted === true ? "text-fg-faint" : undefined}>{value}</span>}
      control={
        action === null ? undefined : (
          <Button
            variant="secondary"
            size="md"
            aria-label={`${action} ${title.toLowerCase()}`}
            onClick={onEdit}
          >
            {action}
          </Button>
        )
      }
    />
  );
}

function SignedInRows({ user }: { readonly user: CloudUser }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [editing, setEditing] = useState<AccountEdit | null>(null);
  const hasPassword = accountHasPassword(user);
  const passwordAction = hasPassword ? "Change" : "Set";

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

  return (
    <>
      <ProfileHeader user={user} busy={busy} onSignOut={() => void signOut()} />
      <EditRow
        title="Display name"
        value={user.name ?? `Using @${user.login}`}
        muted={user.name === null}
        action="Edit"
        onEdit={() => setEditing("name")}
      />
      <EditRow
        title="Email"
        value={user.email ?? "No email on this account"}
        muted={user.email === null}
        action={user.email === null ? "Add" : "Change"}
        onEdit={() => setEditing("email")}
      />
      <EditRow
        title="Password"
        value={passwordSummary(user)}
        muted={!hasPassword}
        action={canSetPassword(user) ? passwordAction : null}
        onEdit={() => setEditing("password")}
      />
      <CloudFeedbackRow feedback={feedback} />
      <AccountEditDialogs user={user} editing={editing} onEditingChange={setEditing} />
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
