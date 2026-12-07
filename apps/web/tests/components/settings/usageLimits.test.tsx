import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ProviderUsageLimitSnapshot, UsageLimitWindow } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { ComposerQuotaChipView } from "../../../src/components/home/ComposerQuotaChip.tsx";
import { UsageLimitsList } from "../../../src/components/settings/usage/UsageLimitBars.tsx";
import {
  composerQuotaWindow,
  formatResetCountdown,
  quotaTone,
} from "../../../src/components/settings/usage/usageLimitFormat.ts";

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

describe("UsageLimitsList", () => {
  test("renders a meter per window with remaining percent, countdown, and tone", () => {
    const html = renderToStaticMarkup(
      <UsageLimitsList
        report={{
          providers: [snapshot([window("5h", 82, { resetsAt: IN_2H_14M }), window("7d", 97)])],
          generatedAt: "2026-12-07T18:00:00.000Z",
        }}
        nowMs={NOW_MS}
      />,
    );

    expect(html).toContain('aria-label="Claude 5h limit used"');
    expect(html).toContain('aria-valuenow="82"');
    expect(html).toContain('data-tone="warning"');
    expect(html).toContain('data-tone="danger"');
    expect(html).toContain("18% left");
    expect(html).toContain("Resets in 2h 14m");
  });

  test("shows the provider message when limits are unavailable", () => {
    const html = renderToStaticMarkup(
      <UsageLimitsList
        report={{
          providers: [
            { ...snapshot([]), status: "unavailable", message: "Sign in to see limits." },
          ],
          generatedAt: "2026-12-07T18:00:00.000Z",
        }}
        nowMs={NOW_MS}
      />,
    );

    expect(html).toContain("Sign in to see limits.");
    expect(html).not.toContain('role="meter"');
  });
});

describe("ComposerQuotaChipView", () => {
  const render = (limits: ProviderUsageLimitSnapshot | undefined, model = "claude-opus-5-5") =>
    renderToStaticMarkup(<ComposerQuotaChipView snapshot={limits} model={model} nowMs={NOW_MS} />);

  test("renders nothing while quota is healthy or unknown", () => {
    expect(render(snapshot([window("5h", 60), window("7d", 74)]))).toBe("");
    expect(render(undefined)).toBe("");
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
