import { Plus as PlusIcon } from "@mynaui/icons-react";
import { type ReactNode, useState } from "react";
import { SignInDialog } from "@/components/account/SignInDialog.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { refreshCloudAccount, useCloudAccount } from "@/lib/cloudAccount.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { BackgroundServiceRow } from "./BackgroundServiceRow.tsx";
import { HatchGroup } from "./HatchGroup.tsx";
import { LinkEnvironmentDialog } from "./LinkEnvironmentDialog.tsx";
import { LinkedEnvironmentList } from "./LinkedEnvironmentList.tsx";
import { SshEnvironmentsGroup } from "./SshEnvironmentsGroup.tsx";

const INTRO =
  "Agents run only on your machines. Scuttle Connect syncs your account and conversation history.";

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

export function EnvironmentsSection() {
  const load = useCloudAccount();
  const { refreshFleet } = useFleet();
  const [signInOpen, setSignInOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const status = load.kind === "ready" ? load.status : null;
  const signedIn = status?.account.kind === "signed-in";

  return (
    <>
      <Intro
        action={
          signedIn ? (
            <Button variant="primary" size="lg" onClick={() => setLinkOpen(true)}>
              <Icon icon={PlusIcon} />
              Link environment
            </Button>
          ) : undefined
        }
      />
      <LinkedEnvironmentList
        refreshToken={refreshToken}
        signedIn={signedIn}
        accountLoading={load.kind === "loading"}
        accountError={load.kind === "failed" ? load.message : null}
        onSignIn={() => setSignInOpen(true)}
        onRetryAccount={() => void refreshCloudAccount()}
      >
        <BackgroundServiceRow />
      </LinkedEnvironmentList>
      <HatchGroup />
      <SshEnvironmentsGroup />
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
      {signedIn && status !== null && (
        <LinkEnvironmentDialog
          open={linkOpen}
          onOpenChange={setLinkOpen}
          cloudUrl={status.cloudUrl}
          onLinked={() => {
            setRefreshToken((token) => token + 1);
            refreshFleet();
          }}
        />
      )}
    </>
  );
}
