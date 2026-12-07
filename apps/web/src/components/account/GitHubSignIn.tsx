import { ExternalLink as ExternalLinkIcon, Github as GithubIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CloudSignInStart, CloudStatus } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { externalHref, openExternalUrl } from "@/components/git/gitApi.ts";
import { getCloudApi } from "@/components/settings/cloudClient.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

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
    <div className="space-y-2.5 rounded-control bg-fg/[0.04] px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--color-edge)]">
      <div>
        <div className="font-mono text-[1.1875rem] leading-7 font-medium tracking-[0.18em] text-fg select-all">
          {flow.userCode}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-label text-fg-muted">
          <DotSpinner variant="loading" label="Waiting for sign-in" />
          Confirm this code on GitHub. Waiting…
        </div>
      </div>
      <div className="flex items-center justify-end gap-1.5">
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

export function GitHubSignIn({
  onSignedIn,
}: {
  readonly onSignedIn: (status: CloudStatus) => void;
}) {
  const [flow, setFlow] = useState<CloudSignInStart | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        if (result.status === "signed-in") onSignedIn(result.cloud);
        else setError("The code expired. Start GitHub sign-in again.");
      } catch (cause) {
        if (!active) return;
        setFlow(null);
        setError(describeApiError(cause, "GitHub sign-in failed."));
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
    setError(null);
    try {
      const api = await getCloudApi();
      setFlow(await api.startSignIn());
    } catch (cause) {
      setError(describeApiError(cause, "Could not start GitHub sign-in."));
    }
    setStarting(false);
  };

  return (
    <div className="space-y-2">
      {flow === null ? (
        <Button
          variant="secondary"
          size="lg"
          disabled={starting}
          className="w-full"
          onClick={() => void start()}
        >
          <Icon icon={GithubIcon} />
          {starting ? "Starting…" : "Continue with GitHub"}
        </Button>
      ) : (
        <SignInCode flow={flow} onCancel={() => setFlow(null)} />
      )}
      {error !== null && <DialogAlert message={error} wrap />}
    </div>
  );
}
