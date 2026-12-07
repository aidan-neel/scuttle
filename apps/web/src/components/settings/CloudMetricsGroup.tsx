import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus, TelemetryBlocker } from "@scuttle/contracts";
import { useState } from "react";
import type { Feedback } from "@/components/git/fields.tsx";
import { setCloudStatus } from "@/lib/cloudAccount.ts";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { CloudPrivacyPolicy } from "./CloudPrivacyPolicy.tsx";
import { SettingsGroup, SwitchRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

const BLOCKED_TEXT: Record<TelemetryBlocker, string> = {
  DO_NOT_TRACK: "Turned off by DO_NOT_TRACK=1 in the environment that started Scuttle.",
  SCUTTLE_TELEMETRY: "Turned off by SCUTTLE_TELEMETRY=0 in the environment that started Scuttle.",
};

const SENT = [
  "What happened, such as app started or turn completed",
  "A random install id, made on this machine and replaced every 30 days",
  "Provider, model, token counts, turn duration, and estimated cost",
  "App version, operating system, and whether it is the desktop app",
  "When signed in, a keyed hash of your account id (never your name, email, or GitHub handle)",
] as const;

const NEVER_SENT = [
  "Prompts, replies, thinking, or tool output",
  "File names, paths, contents, or repository names",
  "Your name, GitHub handle, email, or raw account id",
  "API keys, tokens, or any other secret",
] as const;

function FactList({
  title,
  items,
}: {
  readonly title: string;
  readonly items: ReadonlyArray<string>;
}) {
  return (
    <div className="min-w-0">
      <div className="text-label font-medium text-fg-secondary">{title}</div>
      <ul className="mt-1 list-outside list-disc space-y-0.5 pl-4 text-label text-fg-muted">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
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
          blockedBy === null
            ? "Counts of which providers and models people use and how the app performs. No account needed."
            : BLOCKED_TEXT[blockedBy]
        }
        checked={enabled && blockedBy === null}
        disabled={busy || blockedBy !== null}
        onCheckedChange={(next) => void setEnabled(next)}
      />
      <div className="grid gap-4 px-4 py-3 sm:grid-cols-2">
        <FactList title="What is sent" items={SENT} />
        <FactList title="Never sent" items={NEVER_SENT} />
      </div>
      <CloudFeedbackRow feedback={feedback} />
      <CloudPrivacyPolicy />
    </SettingsGroup>
  );
}
