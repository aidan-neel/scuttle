import { describe, expect, test } from "bun:test";
import type { ProviderUsageLimitSnapshot, UsageLimitWindow } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { QuotaAccountList } from "../../../src/components/quota/QuotaAccountList.tsx";
import { QuotaPillView } from "../../../src/components/quota/QuotaPill.tsx";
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
    expect(accounts.map(quotaSummary)[0]).toBe("Plan limits: codex 7d, 91% used");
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

describe("QuotaPill", () => {
  const view = (...providers: ReadonlyArray<ProviderUsageLimitSnapshot>) =>
    renderToStaticMarkup(<QuotaPillView providers={providers} nowMs={NOW_MS} />);

  test("shows only the tightest window of every account", () => {
    const html = view(
      account("claude", [window("session", "5h", 10), window("weekly", "7d", 20)]),
      account("codex", [window("session", "5h", 30), window("weekly", "7d", 60)]),
    );
    expect(html).toContain('aria-label="Plan limits: codex 7d, 60% used"');
    expect(html.match(/\d+%/g)).toEqual(["60%", "60%"]);
  });

  test("changes tone only near a limit", () => {
    const at = (usedPercent: number) =>
      view(account("claude", [window("weekly", "7d", usedPercent)]));
    expect(at(60)).toContain("text-fg-muted");
    expect(at(85)).toContain("text-warning");
    expect(at(100)).toContain("text-danger");
  });

  test("stays out of the way when no account reports limits", () => {
    expect(view(account("local", []))).toBe("");
  });
});
