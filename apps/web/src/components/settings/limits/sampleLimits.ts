import type { ProviderUsageLimitSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";

export const SAMPLE_LIMITS_NOW_MS = Date.parse("2026-01-01T12:00:00.000Z");

const resetIn = (minutes: number) =>
  new Date(SAMPLE_LIMITS_NOW_MS + minutes * 60_000).toISOString();

export const SAMPLE_PROVIDER_LIMITS: ReadonlyArray<ProviderUsageLimitSnapshot> = [
  {
    providerId: ProviderId.make("sample-claude"),
    providerKind: "claude",
    providerName: "Claude Code",
    status: "ok",
    source: "probe",
    updatedAt: new Date(SAMPLE_LIMITS_NOW_MS).toISOString(),
    windows: [
      {
        id: "session",
        kind: "session",
        label: "5h",
        usedPercent: 38,
        remainingPercent: 62,
        resetsAt: resetIn(134),
        status: "ok",
      },
      {
        id: "weekly",
        kind: "weekly",
        label: "7d",
        usedPercent: 21,
        remainingPercent: 79,
        resetsAt: resetIn(4 * 1440),
        status: "ok",
      },
    ],
  },
  {
    providerId: ProviderId.make("sample-codex"),
    providerKind: "codex",
    providerName: "Codex",
    status: "ok",
    source: "probe",
    updatedAt: new Date(SAMPLE_LIMITS_NOW_MS).toISOString(),
    windows: [
      {
        id: "session",
        kind: "session",
        label: "5h",
        usedPercent: 12,
        remainingPercent: 88,
        resetsAt: resetIn(260),
        status: "ok",
      },
    ],
  },
];
