import {
  ExternalLink as ExternalLinkIcon,
  Github as GithubIcon,
  Logout as LogoutIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import {
  type CloudSignInStart,
  type CloudStatus,
  type CloudUser,
  DEFAULT_CLOUD_URL,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";
import type { Feedback } from "@/components/git/fields.tsx";
import { externalHref, openExternalUrl } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { forgetLastKnownVersion } from "./cloudSync.ts";
import { SettingsGroup, SettingsRow, TextField } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

const MIN_POLL_SECONDS = 1;

function SignInCode({
  flow,
  onCancel,
}: {
  readonly flow: CloudSignInStart;
  readonly onCancel: () => void;
}) {
  const href = externalHref(flow.verificationUriComplete);

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <div className="font-mono text-[1.1875rem] leading-7 font-medium tracking-[0.18em] text-fg select-all">
          {flow.userCode}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-label text-fg-muted">
          <DotSpinner variant="loading" label="Waiting for sign-in" />
          Confirm this code on the sign-in page. Waiting for GitHub…
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={href === null}
          onClick={() => {
            if (href !== null) openExternalUrl(href);
          }}
        >
          <Icon icon={ExternalLinkIcon} />
          Open sign-in page
        </Button>
      </div>
    </div>
  );
}

function SignedOutRow({ onStatus }: { readonly onStatus: (status: CloudStatus) => void }) {
  const [flow, setFlow] = useState<CloudSignInStart | null>(null);
  const [starting, setStarting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  useEffect(() => {
    if (flow === null) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (seconds: number) => {
      timer = setTimeout(() => void poll(), Math.max(MIN_POLL_SECONDS, seconds) * 1000);
    };
    const poll = async () => {
      try {
        const api = await getCloudApi();
        const result = await api.pollSignIn();
        if (!active) return;
        if (result.status === "pending") return schedule(result.intervalSeconds);
        setFlow(null);
        if (result.status === "signed-in") onStatus(result.cloud);
        else setFeedback({ tone: "error", text: "The code expired. Start sign-in again." });
      } catch (error) {
        if (!active) return;
        setFlow(null);
        setFeedback({ tone: "error", text: describeApiError(error, "Sign-in failed.") });
      }
    };
    schedule(flow.intervalSeconds);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [flow]);

  const start = async () => {
    setStarting(true);
    setFeedback(null);
    try {
      const api = await getCloudApi();
      setFlow(await api.startSignIn());
    } catch (error) {
      setFeedback({ tone: "error", text: describeApiError(error, "Could not start sign-in.") });
    }
    setStarting(false);
  };

  return (
    <>
      {flow === null ? (
        <SettingsRow
          title="Not signed in"
          description="Sign in to sync settings across devices and link remote machines. Everything else stays local."
          control={
            <Button variant="primary" disabled={starting} onClick={() => void start()}>
              <Icon icon={GithubIcon} />
              {starting ? "Starting…" : "Sign in with GitHub"}
            </Button>
          }
        />
      ) : (
        <SignInCode flow={flow} onCancel={() => setFlow(null)} />
      )}
      <CloudFeedbackRow feedback={feedback} />
    </>
  );
}

function Avatar({ user }: { readonly user: CloudUser }) {
  const src = externalHref(user.avatarUrl);
  if (src !== null) {
    return <img src={src} alt="" className="size-8 shrink-0 rounded-full bg-fg/6" />;
  }

  return (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-fg/8 text-label font-medium text-fg-secondary"
    >
      {user.login.slice(0, 1).toUpperCase()}
    </span>
  );
}

function SignedInRows({
  user,
  onRefresh,
}: {
  readonly user: CloudUser;
  readonly onRefresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const signOut = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const api = await getCloudApi();
      await api.signOut();
      await onRefresh();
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
      await onRefresh();
    } catch (error) {
      setFeedback({
        tone: "error",
        text: describeApiError(error, "Could not delete the cloud account."),
      });
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Avatar user={user} />
        <div className="min-w-0 flex-1 basis-40">
          <div className="truncate text-body text-fg">{user.name ?? user.login}</div>
          <div className="truncate text-label text-fg-muted">@{user.login} on GitHub</div>
        </div>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void signOut()}>
          <Icon icon={LogoutIcon} />
          Sign out
        </Button>
      </div>
      <SettingsRow
        title="Delete cloud account"
        description="Removes your account and synced data from Scuttle Cloud. Local data stays."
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
        title="Delete your cloud account?"
        description="Scuttle Cloud deletes your user record, synced settings, sign-in sessions, and every linked environment. Linked machines stop reporting in. Threads, code, and settings on this machine stay."
        confirmLabel="Delete account"
        onConfirm={deleteAccount}
      />
    </>
  );
}

function CloudServerRow({
  cloudUrl,
  onStatus,
}: {
  readonly cloudUrl: string;
  readonly onStatus: (status: CloudStatus) => void;
}) {
  const [draft, setDraft] = useState(cloudUrl);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const next = draft.trim();
  const changed = next.length > 0 && next !== cloudUrl;

  const save = async () => {
    if (!changed) return;
    setBusy(true);
    setFeedback(null);
    try {
      const api = await getCloudApi();
      onStatus(await api.setCloudUrl(next));
    } catch (error) {
      setFeedback({ tone: "error", text: describeApiError(error, "Could not save the server.") });
    }
    setBusy(false);
  };

  return (
    <>
      <SettingsRow
        title="Cloud server"
        description="Where sign-in, sync, and pairing go. Changing it signs you out."
        control={
          <div className="flex flex-wrap items-center gap-2">
            <TextField
              value={draft}
              onChange={setDraft}
              onEnter={() => void save()}
              placeholder={DEFAULT_CLOUD_URL}
              label="Cloud server URL"
            />
            <Button disabled={!changed || busy} onClick={() => void save()}>
              Save
            </Button>
          </div>
        }
      />
      <CloudFeedbackRow feedback={feedback} />
    </>
  );
}

export function CloudAccountGroup({
  status,
  onStatus,
  onRefresh,
}: {
  readonly status: CloudStatus;
  readonly onStatus: (status: CloudStatus) => void;
  readonly onRefresh: () => Promise<void>;
}) {
  return (
    <SettingsGroup title="Account" anchor={settingsGroupAnchor("cloud", "account")}>
      {status.account.kind === "signed-in" ? (
        <SignedInRows user={status.account.user} onRefresh={onRefresh} />
      ) : (
        <SignedOutRow onStatus={onStatus} />
      )}
      <CloudServerRow key={status.cloudUrl} cloudUrl={status.cloudUrl} onStatus={onStatus} />
    </SettingsGroup>
  );
}
