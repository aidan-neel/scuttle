import { Logout as LogoutIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ForgeStatus } from "@scuttle/contracts";
import { useState } from "react";
import { SettingsGroup, SettingsRow } from "@/components/settings/primitives.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { cn } from "@/lib/utils";
import { type Feedback, FeedbackLine } from "./fields.tsx";
import { FORGE_NAME, ForgeLogo } from "./ForgeLogo.tsx";
import { ForgeTokenForm } from "./ForgeTokenForm.tsx";
import { externalHref, getGitApi } from "./gitApi.ts";
import { GithubSignIn } from "./GithubSignIn.tsx";

const CLI_NAME = { github: "gh", gitlab: "glab" } as const;

const SOURCE_LABEL: Record<ForgeStatus["authSource"], string> = {
  oauth: "Signed in with GitHub",
  token: "Personal access token",
  "gh-cli": "GitHub CLI",
  "glab-cli": "GitLab CLI",
  none: "Not connected",
};

const connectionSummary = (status: ForgeStatus): string =>
  status.connected ? `${SOURCE_LABEL[status.authSource]} · ${status.host}` : "Not connected";

const cliSummary = (status: ForgeStatus): string => {
  const cli = CLI_NAME[status.forge];
  if (!status.cliInstalled) return `Not installed. Install ${cli} to use your existing login.`;
  const version = status.cliVersion !== null ? `${cli} ${status.cliVersion}` : cli;
  return status.cliAuthenticated
    ? `${version} · signed in`
    : `${version} · run \`${cli} auth login\` to sign in`;
};

function AccountRow({
  status,
  username,
}: {
  readonly status: ForgeStatus;
  readonly username: string;
}) {
  const avatar = externalHref(status.avatarUrl);

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      {avatar !== null ? (
        <img src={avatar} alt="" className="size-8 shrink-0 rounded-full bg-fg/6" />
      ) : (
        <Identicon name={username} size="lg" className="shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-body font-medium text-fg">
          {status.displayName ?? `@${username}`}
        </div>
        {status.displayName !== null && (
          <div className="truncate text-label text-fg-muted">@{username}</div>
        )}
      </div>
    </div>
  );
}

function CliSignInOffer({
  oauthAvailable,
  onStatus,
}: {
  readonly oauthAvailable: boolean;
  readonly onStatus: (status: ForgeStatus) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-label text-fg-muted">
          Sign in here to use a different account than the GitHub CLI.
        </p>
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Cancel" : "Sign in"}
        </Button>
      </div>
      {open && <GithubSignIn oauthAvailable={oauthAvailable} onSignedIn={onStatus} />}
    </div>
  );
}

function SignInBody({
  status,
  onStatus,
}: {
  readonly status: ForgeStatus;
  readonly onStatus: (status: ForgeStatus) => void;
}) {
  if (status.forge === "gitlab") {
    if (status.hasStoredCredential) return null;
    return <ForgeTokenForm forge="gitlab" onConnected={onStatus} className="px-4 py-3" />;
  }

  if (!status.connected) {
    return (
      <div className="px-4 py-3">
        <GithubSignIn oauthAvailable={status.oauthAvailable} onSignedIn={onStatus} />
      </div>
    );
  }

  if (status.hasStoredCredential) return null;
  return <CliSignInOffer oauthAvailable={status.oauthAvailable} onStatus={onStatus} />;
}

export function ForgeCard({
  status,
  onStatus,
}: {
  readonly status: ForgeStatus;
  readonly onStatus: (status: ForgeStatus) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const signOut = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const api = await getGitApi();
      onStatus(await api.disconnectForge(status.forge));
    } catch (error) {
      setFeedback({ tone: "error", text: describeApiError(error, "Could not sign out.") });
    }
    setBusy(false);
  };

  return (
    <SettingsGroup>
      <div className="flex items-center gap-3 px-4 py-3">
        <ForgeLogo forge={status.forge} className="size-[1.1875rem]" />
        <div className="min-w-0 flex-1">
          <div className="text-body font-medium text-fg">{FORGE_NAME[status.forge]}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-label text-fg-muted">
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                status.connected ? "bg-success" : "bg-fg-faint",
              )}
            />
            <span className="truncate">{connectionSummary(status)}</span>
          </div>
        </div>
        {status.hasStoredCredential && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void signOut()}>
            <Icon icon={LogoutIcon} />
            Sign out
          </Button>
        )}
      </div>
      {status.connected && status.username !== null && (
        <AccountRow status={status} username={status.username} />
      )}
      {feedback !== null && (
        <div className="px-4 py-2">
          <FeedbackLine feedback={feedback} />
        </div>
      )}
      {!status.connected && <SignInBody status={status} onStatus={onStatus} />}
      <SettingsRow title={`${CLI_NAME[status.forge]} CLI`} description={cliSummary(status)} />
      {status.connected && <SignInBody status={status} onStatus={onStatus} />}
    </SettingsGroup>
  );
}
