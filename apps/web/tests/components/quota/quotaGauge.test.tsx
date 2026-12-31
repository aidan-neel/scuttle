import { describe, expect, test } from "bun:test";
import type { ProviderUsageLimitSnapshot, UsageLimitWindow } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { QuotaAccountList } from "../../../src/components/quota/QuotaAccountList.tsx";
import { QuotaGaugeBarView } from "../../../src/components/quota/QuotaGaugeBar.tsx";
import { quotaAccounts, quotaSummary } from "../../../src/components/quota/quotaGauge.ts";

const NOW_MS = Date.parse("2026-12-07T18:00:00.000Z");
const HOUR_MS = 3_600_000;
const inHours = (hours: number) => new Date(NOW_MS + hours * HOUR_MS).toISOString();

const window = (
  kind: UsageLimitWindow["kind"],
  label: string,
  usedPercent: number,
  resetsAt = inHours(kind === "session" ? 2.5 : 84),
): UsageLimitWindow => ({
  id: label,
  kind,
  label,
  usedPercent,
  remainingPercent: 100 - usedPercent,
  resetsAt,
  status: usedPercent >= 100 ? "exhausted" : usedPercent >= 80 ? "warning" : "ok",
});

const account = (
  id: string,
  windows: ReadonlyArray<UsageLimitWindow>,
): ProviderUsageLimitSnapshot => ({
  providerId: ProviderId.make(id),
  providerKind: id.startsWith("codex") ? "codex" : "claude",
  providerName: id,
  status: "ok",
  source: "probe",
  windows,
  updatedAt: "2026-12-07T18:00:00.000Z",
});

const list = (...providers: ReadonlyArray<ProviderUsageLimitSnapshot>) =>
  renderToStaticMarkup(
    <QuotaAccountList accounts={quotaAccounts(providers, NOW_MS)} nowMs={NOW_MS} />,
  );

describe("quotaAccounts", () => {
  test("puts the account closest to its cap first and drops the ones without limits", () => {
    const accounts = quotaAccounts(
      [
        account("claude-work", [window("session", "5h", 10), window("weekly", "7d", 30)]),
        account("local", []),
        account("codex", [window("session", "5h", 5), window("weekly", "7d", 91)]),
      ],
      NOW_MS,
    );

    expect(accounts.map(({ snapshot }) => snapshot.providerName)).toEqual(["codex", "claude-work"]);
    expect(accounts.map(quotaSummary)[0]).toBe("Plan limits: codex 7d, 9% left");
  });

  test("shows the fullest 5-hour and weekly windows in the trigger", () => {
    const [first] = quotaAccounts(
      [
        account("claude", [
          window("session", "5h", 20),
          window("weekly", "7d", 40),
          window("weekly", "7d · Opus", 60),
        ]),
      ],
      NOW_MS,
    );

    expect(first?.bars.map(({ label }) => label)).toEqual(["5h", "7d · Opus"]);
  });

  test("falls back to whatever window an account has", () => {
    const [first] = quotaAccounts([account("claude", [window("monthly", "Month", 20)])], NOW_MS);
    expect(first?.bars.map(({ label }) => label)).toEqual(["Month"]);
  });

  test("ranks a window that has since reset as unused", () => {
    const accounts = quotaAccounts(
      [
        account("claude", [window("session", "5h", 100, inHours(-1))]),
        account("codex", [window("session", "5h", 10)]),
      ],
      NOW_MS,
    );
    expect(accounts[0]?.snapshot.providerName).toBe("codex");
  });
});

describe("quota rows", () => {
  test("warns when use is on course to run out before the reset", () => {
    const html = list(account("claude", [window("session", "5h", 75)]));
    expect(html).toContain("25% left");
    expect(html).toContain("Resets in 2h 30m");
    expect(html).toContain("Runs out in 50m");
  });

  test("marks steady use as on pace", () => {
    const html = list(account("claude", [window("weekly", "7d", 30)]));
    expect(html).toContain("On pace");
    expect(html).not.toContain("Runs out");
  });

  test("says when nothing is left", () => {
    const html = list(account("claude", [window("weekly", "7d", 100)]));
    expect(html).toContain("None left");
    expect(html).not.toContain("On pace");
  });
});

describe("QuotaGaugeBar", () => {
  const view = (...providers: ReadonlyArray<ProviderUsageLimitSnapshot>) =>
    renderToStaticMarkup(<QuotaGaugeBarView providers={providers} nowMs={NOW_MS} />);

  test("names the tightest account and shows at most three", () => {
    const html = view(
      ...["claude-a", "claude-b", "codex-a", "codex-b"].map((id, index) =>
        account(id, [window("session", "5h", index * 10), window("weekly", "7d", index * 20)]),
      ),
    );
    expect(html).toContain('aria-label="Plan limits: codex-b 7d, 40% left"');
    expect(html.match(/role="meter"/g)).toHaveLength(6);
    expect(html).not.toContain("claude-a");
  });

  test("stays out of the way when no account reports limits", () => {
    expect(view(account("local", []))).toBe("");
  });
});
