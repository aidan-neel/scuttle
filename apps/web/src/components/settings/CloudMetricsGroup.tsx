import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus, TelemetryBlocker } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import type { Feedback } from "@/components/git/fields.tsx";
import { setCloudStatus } from "@/lib/cloudAccount.ts";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { PrivacyPolicyDialog, WhatsCollectedDialog } from "./CloudMetricsDialogs.tsx";
import { SettingsGroup, SwitchRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

const BLOCKED_TEXT: Record<TelemetryBlocker, string> = {
  DO_NOT_TRACK: "Turned off by DO_NOT_TRACK=1 in the environment that started Scuttle.",
  SCUTTLE_TELEMETRY: "Turned off by SCUTTLE_TELEMETRY=0 in the environment that started Scuttle.",
};

export function InlineLink({
  onClick,
  children,
}: {
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      onClick={onClick}
      className="cursor-pointer rounded-[0.25rem] text-label text-fg-secondary underline decoration-fg/25 underline-offset-[3px] outline-none transition-colors duration-(--dur-hover) ease-hover hover:text-fg hover:decoration-fg/60 focus-visible:shadow-focus"
    >
      {children}
    </button>
  );
}

export function PrivacyPolicyLink() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <InlineLink onClick={() => setOpen(true)}>Privacy policy</InlineLink>
      <PrivacyPolicyDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

function MetricsLinks() {
  const [collectedOpen, setCollectedOpen] = useState(false);

  return (
    <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
      <InlineLink onClick={() => setCollectedOpen(true)}>What's collected</InlineLink>
      <span aria-hidden className="size-0.5 rounded-full bg-fg-faint" />
      <PrivacyPolicyLink />
      <WhatsCollectedDialog open={collectedOpen} onOpenChange={setCollectedOpen} />
    </span>
  );
}

export function CloudMetricsGroup({ status }: { readonly status: CloudStatus }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const { enabled, blockedBy } = status.telemetry;

  const setEnabled = async (next: boolean) => {
    setBusy(true);
    setFeedback(null);
    try {
      const api = await getCloudApi();
      setCloudStatus(await api.setTelemetryEnabled(next));
    } catch (error) {
      setFeedback({
        tone: "error",
        text: describeApiError(error, "Could not change the metrics setting."),
      });
    }
    setBusy(false);
  };

  return (
    <SettingsGroup title="Usage metrics" anchor={settingsGroupAnchor("cloud", "metrics")}>
      <SwitchRow
        title="Send usage metrics"
        description={
          <>
            {blockedBy === null
              ? "Anonymous counts that help improve Scuttle. No prompts, code, or secrets."
              : BLOCKED_TEXT[blockedBy]}
            <MetricsLinks />
          </>
        }
        checked={enabled && blockedBy === null}
        disabled={busy || blockedBy !== null}
        onCheckedChange={(next) => void setEnabled(next)}
      />
      <CloudFeedbackRow feedback={feedback} />
    </SettingsGroup>
  );
}
