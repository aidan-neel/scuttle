import { Plus as PlusIcon } from "@mynaui/icons-react";
import type { CloudStatus } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { Skeleton } from "skullet/react";
import { SignInDialog } from "@/components/account/SignInDialog.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { refreshCloudAccount, useCloudAccount } from "@/lib/cloudAccount.ts";
import { CloudUnavailableRow } from "./CloudFeedback.tsx";
import { LinkEnvironmentDialog } from "./LinkEnvironmentDialog.tsx";
import { EnvironmentsEmptyState, LinkedEnvironmentList } from "./LinkedEnvironmentList.tsx";
import { SettingsGroup } from "./primitives.tsx";

const INTRO =
  "Machines linked to your Scuttle Connect account. Link one to see when it is online and which version it runs.";

function Intro({ action }: { readonly action?: ReactNode }) {
  return (
    <div className="-mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <p className="max-w-[26rem] min-w-0 flex-1 basis-64 text-label text-pretty text-fg-muted">
        {INTRO}
      </p>
      {action}
    </div>
  );
}

function SignedOut() {
  const [signInOpen, setSignInOpen] = useState(false);

  return (
    <>
      <Intro />
      <SettingsGroup title="Linked environments">
        <EnvironmentsEmptyState
          title="Sign in to link machines"
          description="Linked machines belong to your Scuttle Connect account. Sign in first, then link a machine with a pairing code."
          action={
            <Button variant="primary" size="lg" onClick={() => setSignInOpen(true)}>
              Sign in
            </Button>
          }
        />
      </SettingsGroup>
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
    </>
  );
}

function SignedIn({ status }: { readonly status: CloudStatus }) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  return (
    <>
      <Intro
        action={
          <Button variant="primary" size="lg" onClick={() => setLinkOpen(true)}>
            <Icon icon={PlusIcon} />
            Link environment
          </Button>
        }
      />
      <LinkedEnvironmentList
        refreshToken={refreshToken}
        emptyAction={
          <Button variant="secondary" size="md" onClick={() => setLinkOpen(true)}>
            Link your first machine
          </Button>
        }
      />
      <LinkEnvironmentDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        cloudUrl={status.cloudUrl}
        onLinked={() => setRefreshToken((token) => token + 1)}
      />
    </>
  );
}

export function EnvironmentsSection() {
  const load = useCloudAccount();

  if (load.kind === "failed") {
    return (
      <SettingsGroup title="Linked environments">
        <CloudUnavailableRow message={load.message} onRetry={() => void refreshCloudAccount()} />
      </SettingsGroup>
    );
  }

  if (load.kind === "loading") {
    return (
      <SettingsGroup title="Linked environments">
        <Skeleton loading id="settings-environments-status" label="Loading linked environments">
          <div aria-hidden className="flex items-center gap-3 px-4 py-3">
            <span skullet-block="" className="size-8 shrink-0 rounded-control" />
            <div className="min-w-0 flex-1 text-body text-fg">Checking your account</div>
          </div>
        </Skeleton>
      </SettingsGroup>
    );
  }

  const { status } = load;
  if (status.account.kind !== "signed-in") return <SignedOut />;

  return <SignedIn key={`${status.cloudUrl}:${status.account.user.id}`} status={status} />;
}
