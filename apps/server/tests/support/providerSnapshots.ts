import type {
  ProviderKind,
  ProviderModel,
  ProviderSnapshot,
  ProviderUsageLimitSnapshot,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { makeLimitWindow } from "../../src/services/usage/limits/limitWindows.ts";

const model = (slug: string): ProviderModel => ({
  slug,
  name: slug,
  efforts: ["low", "medium", "high", "xhigh"],
});

const MODELS: Partial<Record<ProviderKind, ReadonlyArray<string>>> = {
  claude: ["claude-sonnet-5-6", "claude-opus-5-6", "claude-haiku-5-5", "claude-fable-5-2"],
  codex: ["gpt-6.3", "gpt-6.3-astra", "gpt-6.3-luna"],
  antigravity: ["gemini-4-neon", "gemini-4-carbon"],
  muse: ["muse-ember-1.1"],
};

/** A signed-in account in its own login folder, so it has its own quota. */
export const accountSnapshot = (
  id: string,
  kind: ProviderKind,
  rest: Partial<ProviderSnapshot> = {},
): ProviderSnapshot => ({
  id: ProviderId.make(id),
  kind,
  name: id,
  enabled: true,
  status: "ready",
  binaryPath: kind,
  launchArgs: "",
  homePath: `/accounts/${id}`,
  models: (MODELS[kind] ?? []).map(model),
  checkedAt: "2026-12-07T18:00:00.000Z",
  ...rest,
});

export const accountLimits = (
  account: ProviderSnapshot,
  used: { readonly session: number; readonly weekly: number },
): ProviderUsageLimitSnapshot => ({
  providerId: account.id,
  providerKind: account.kind,
  providerName: account.name,
  status: "ok",
  source: "probe",
  windows: [
    makeLimitWindow({
      id: "session",
      usedPercent: used.session,
      windowMinutes: 300,
      resetsAt: "2099-12-07T20:00:00.000Z",
    }),
    makeLimitWindow({
      id: "weekly",
      usedPercent: used.weekly,
      windowMinutes: 10_080,
      resetsAt: "2099-12-10T20:00:00.000Z",
    }),
  ],
  updatedAt: "2026-12-07T18:00:00.000Z",
});
