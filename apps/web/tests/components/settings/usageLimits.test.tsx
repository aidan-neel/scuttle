import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ProviderUsageLimitSnapshot, UsageLimitWindow } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import type { UsageLimitsState } from "../../../src/lib/usageLimits.ts";
import { ComposerQuotaChipView } from "../../../src/components/home/ComposerQuotaChip.tsx";
import { LimitsView } from "../../../src/components/settings/LimitsSection.tsx";
import { ProviderLimitsList } from "../../../src/components/settings/limits/ProviderLimits.tsx";
import { RefreshLimitsView } from "../../../src/components/settings/limits/RefreshLimits.tsx";
import {
  composerQuotaWindow,
  formatResetCountdown,
  formatResetTime,
  groupProviderLimits,
  limitWindowTitle,
  quotaTone,
  settleProviderLimits,
} from "../../../src/components/settings/limits/limitsModel.ts";

const NOW_MS = Date.parse("2026-12-07T18:00:00.000Z");
const IN_2H_14M = new Date(NOW_MS + (2 * 60 + 14) * 60_000).toISOString();

const window = (
  label: string,
  usedPercent: number,
  overrides: Partial<UsageLimitWindow> = {},
): UsageLimitWindow => ({
  id: label,
  kind: label === "5h" ? "session" : "weekly",
  label,
  usedPercent,
  remainingPercent: 100 - usedPercent,
  status: usedPercent >= 100 ? "exhausted" : usedPercent >= 80 ? "warning" : "ok",
  ...overrides,
});

const snapshot = (windows: ReadonlyArray<UsageLimitWindow>): ProviderUsageLimitSnapshot => ({
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  providerName: "Claude",
  status: "ok",
  source: "probe",
  windows,
  updatedAt: "2026-12-07T18:00:00.000Z",
});

beforeAll(() => GlobalRegistrator.register());

afterAll(() => GlobalRegistrator.unregister());

describe("usage limit formatting", () => {
  test("formats reset countdowns in minutes, hours, and days", () => {
    expect(formatResetCountdown(IN_2H_14M, NOW_MS)).toBe("Resets in 2h 14m");
    expect(formatResetCountdown(new Date(NOW_MS + 9 * 60_000).toISOString(), NOW_MS)).toBe(
      "Resets in 9m",
    );
    expect(formatResetCountdown(new Date(NOW_MS + 3 * 86_400_000).toISOString(), NOW_MS)).toBe(
      "Resets in 3d 0h",
    );
    expect(formatResetCountdown(new Date(NOW_MS - 1).toISOString(), NOW_MS)).toBe("Resets now");
    expect(formatResetCountdown(undefined, NOW_MS)).toBeNull();
  });

  test("uses warning at 80% and danger at 95%", () => {
    expect(quotaTone(79)).toBe("ok");
    expect(quotaTone(80)).toBe("warning");
    expect(quotaTone(95)).toBe("danger");
  });

  test("surfaces a composer window only at 75% or more for the active model", () => {
    const limits = snapshot([window("5h", 74), window("7d · Opus", 90, { models: ["opus"] })]);

    expect(composerQuotaWindow(limits, "claude-sonnet-5-5")).toBeUndefined();
    expect(composerQuotaWindow(limits, "claude-opus-5-5")?.label).toBe("7d · Opus");
  });
});

describe("plan limit model", () => {
  test("treats a window whose reset has passed as full again", () => {
    const lapsed = window("5h", 100, { resetsAt: new Date(NOW_MS - 1).toISOString() });
    const settled = settleProviderLimits({ ...snapshot([lapsed]), status: "exhausted" }, NOW_MS);

    expect(settled.windows[0]?.remainingPercent).toBe(100);
    expect(settled.status).toBe("ok");
  });

  test("keeps the reported status of a provider without windows", () => {
    const unavailable = { ...snapshot([]), status: "unavailable" as const };

    expect(settleProviderLimits(unavailable, NOW_MS).status).toBe("unavailable");
  });

  test("separates providers that report windows from those that do not", () => {
    const metered = snapshot([window("5h", 10)]);
    const unmetered = { ...snapshot([]), providerId: ProviderId.make("codex") };

    expect(groupProviderLimits([unmetered, metered])).toEqual({
      metered: [metered],
      unmetered: [unmetered],
    });
  });

  test("names windows by cadence and falls back to the provider label", () => {
    expect(limitWindowTitle(window("5h", 0))).toBe("Session");
    expect(limitWindowTitle(window("7d · Opus", 0))).toBe("Weekly");
    expect(limitWindowTitle(window("Flash", 0, { kind: "other" }))).toBe("Flash");
  });

  test("gives a reset time only for a reset still ahead", () => {
    expect(formatResetTime(IN_2H_14M, NOW_MS)).not.toBeNull();
    expect(formatResetTime(new Date(NOW_MS - 1).toISOString(), NOW_MS)).toBeNull();
    expect(formatResetTime(undefined, NOW_MS)).toBeNull();
  });
});

describe("ProviderLimitsList", () => {
  test("renders a meter per window with remaining percent, countdown, and tone", () => {
    const html = renderToStaticMarkup(
      <ProviderLimitsList
        providers={[snapshot([window("5h", 82, { resetsAt: IN_2H_14M }), window("7d", 97)])]}
        nowMs={NOW_MS}
      />,
    );

    expect(html).toContain('aria-label="Claude 5h remaining"');
    expect(html).toContain('aria-valuenow="18"');
    expect(html).toContain('data-tone="warning"');
    expect(html).toContain('data-tone="danger"');
    expect(html).toContain("18% left");
    expect(html).toContain("Resets in 2h 14m");
  });

  test("flags a provider that has reached a limit", () => {
    const html = renderToStaticMarkup(
      <ProviderLimitsList
        providers={[{ ...snapshot([window("5h", 100)]), status: "exhausted" }]}
        nowMs={NOW_MS}
      />,
    );

    expect(html).toContain("Limit reached");
    expect(html).toContain("None left");
  });

  test("lists providers without limits apart, with their message", () => {
    const html = renderToStaticMarkup(
      <ProviderLimitsList
        providers={[{ ...snapshot([]), status: "unavailable", message: "Sign in to see limits." }]}
        nowMs={NOW_MS}
      />,
    );

    expect(html).toContain("Sign in to see limits.");
    expect(html).not.toContain('role="meter"');
  });
});

describe("LimitsView", () => {
  const render = (state: UsageLimitsState) =>
    renderToStaticMarkup(<LimitsView state={state} nowMs={NOW_MS} onRetry={() => undefined} />);
  const report = { providers: [snapshot([window("5h", 40)])], generatedAt: IN_2H_14M };

  test("shows the load error with a retry when no report has arrived", () => {
    const html = render({ kind: "error", message: "Server unreachable." });

    expect(html).toContain('role="alert"');
    expect(html).toContain("Server unreachable.");
    expect(html).toContain("Retry");
  });

  test("keeps the last report visible when a refresh fails", () => {
    const html = render({
      kind: "ready",
      report,
      refresh: { kind: "failed", message: "Server unreachable." },
    });

    expect(html).toContain("Refresh failed, showing the last report: Server unreachable.");
    expect(html).toContain('aria-label="Claude 5h remaining"');
  });
});

describe("RefreshLimitsView", () => {
  const render = (state: UsageLimitsState) =>
    renderToStaticMarkup(<RefreshLimitsView state={state} onRefresh={() => undefined} />);
  const report = { providers: [], generatedAt: IN_2H_14M };

  test("marks the refresh control busy while checking", () => {
    const html = render({ kind: "ready", report, refresh: { kind: "refreshing" } });

    expect(html).toContain('aria-label="Refresh plan limits"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Checking providers…");
  });

  test("offers a refresh without a status once the providers have answered", () => {
    const html = render({ kind: "ready", report, refresh: { kind: "idle" } });

    expect(html).toContain('aria-busy="false"');
    expect(html).not.toContain("Checking providers…");
  });
});

describe("ComposerQuotaChipView", () => {
  const render = (limits: ProviderUsageLimitSnapshot | undefined, model = "claude-opus-5-5") =>
    renderToStaticMarkup(<ComposerQuotaChipView snapshot={limits} model={model} nowMs={NOW_MS} />);

  test("renders nothing while quota is healthy or unknown", () => {
    expect(render(snapshot([window("5h", 60), window("7d", 74)]))).toBe("");
    expect(render(undefined)).toBe("");
  });

  test("clears the warning when the window resets just like the Limits page", () => {
    expect(
      render(snapshot([window("5h", 100, { resetsAt: new Date(NOW_MS).toISOString() })])),
    ).toBe("");
  });

  test("shows a calm warning chip with remaining percent near the limit", () => {
    const html = render(snapshot([window("5h", 78, { resetsAt: IN_2H_14M }), window("7d", 20)]));

    expect(html).toContain('data-composer-quota="warning"');
    expect(html).toContain("22% left");
    expect(html).toContain('aria-label="Claude 5h limit: 22% left"');
  });

  test("shows a danger chip once the limit is reached", () => {
    const html = render(snapshot([window("5h", 100)]));

    expect(html).toContain('data-composer-quota="danger"');
    expect(html).toContain("5h limit reached");
  });
});
