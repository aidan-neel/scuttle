import {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  Copy as CopyIcon,
  ExternalLink as ExternalLinkIcon,
} from "@mynaui/icons-react";
import type { DeviceFlowStart, ForgeStatus } from "@scuttle/contracts";
import { useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { InlineCodeText } from "@/components/ui/CodePill.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { FeedbackLine } from "./fields.tsx";
import { ForgeLogo } from "./ForgeLogo.tsx";
import { ForgeTokenForm } from "./ForgeTokenForm.tsx";
import { openExternalUrl } from "./gitApi.ts";
import { useGithubDeviceFlow } from "./useGithubDeviceFlow.ts";

const CLI_HINT = "Running `gh auth login` in a terminal also works.";

function DeviceCodePanel({
  flow,
  onCancel,
}: {
  readonly flow: DeviceFlowStart;
  readonly onCancel: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(flow.userCode);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      role="group"
      aria-label="GitHub device code"
      className="w-full rounded-control bg-(--wash) shadow-raised px-3.5 py-3 text-left"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 font-mono text-[1.1875rem] leading-7 font-medium tracking-[0.18em] text-fg select-all">
          {flow.userCode}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => void copy()}>
            <Icon icon={copied ? CheckIcon : CopyIcon} />
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button variant="primary" size="sm" onClick={() => openExternalUrl(flow.verificationUri)}>
            <Icon icon={ExternalLinkIcon} />
            Open GitHub
          </Button>
        </div>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 text-label text-fg-muted">
        <DotSpinner variant="loading" label="Waiting for authorization" />
        <span className="min-w-0 flex-1">Enter this code on GitHub. Waiting for approval…</span>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function GithubSignIn({
  oauthAvailable,
  onSignedIn,
  align = "start",
  className,
}: {
  readonly oauthAvailable: boolean;
  readonly onSignedIn: (status: ForgeStatus) => void;
  readonly align?: "start" | "center";
  readonly className?: string;
}) {
  const device = useGithubDeviceFlow(onSignedIn);
  const [tokenOpen, setTokenOpen] = useState(false);
  const tokenId = useId();
  const centered = align === "center";

  if (!oauthAvailable) {
    return (
      <div className={cn("flex w-full flex-col gap-2", className)}>
        <ForgeTokenForm forge="github" onConnected={onSignedIn} />
        <p className="text-meta text-pretty text-fg-muted">
          <InlineCodeText text={CLI_HINT} />
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex w-full flex-col gap-2.5",
        centered ? "items-center" : "items-start",
        className,
      )}
    >
      {device.flow === null ? (
        <Button
          variant="primary"
          size="lg"
          disabled={device.starting}
          onClick={() => void device.start()}
        >
          {device.starting ? (
            <DotSpinner variant="working" label="Starting sign-in" />
          ) : (
            <ForgeLogo forge="github" className="size-4 text-on-primary" />
          )}
          Sign in with GitHub
        </Button>
      ) : (
        <DeviceCodePanel flow={device.flow} onCancel={device.cancel} />
      )}
      <FeedbackLine feedback={device.feedback} />
      <button
        type="button"
        tabIndex={0}
        aria-expanded={tokenOpen}
        aria-controls={tokenId}
        onClick={() => setTokenOpen((open) => !open)}
        className="flex h-6 items-center gap-1 rounded-chip px-1 text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
      >
        Or use a personal access token
        <Icon
          icon={ChevronDownIcon}
          className={cn(
            "size-3.5 transition-transform duration-(--dur-hover)",
            tokenOpen && "rotate-180",
          )}
        />
      </button>
      {tokenOpen && (
        <div id={tokenId} className="w-full">
          <ForgeTokenForm forge="github" onConnected={onSignedIn} showTitle={false} />
        </div>
      )}
    </div>
  );
}
