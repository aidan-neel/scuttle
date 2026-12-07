import { describe, expect, it } from "bun:test";
import * as Schema from "effect/Schema";
import {
  ProviderUsageLimitSnapshot,
  ServerPushEvent,
  settleUsageLimitWindow,
  type UsageLimitWindow,
  usageLimitWindowStatus,
  windowLimitsModel,
  worstUsageLimitStatus,
} from "../src/index.ts";

const window = (overrides: Partial<UsageLimitWindow> = {}): UsageLimitWindow => ({
  id: "five_hour",
  kind: "session",
  label: "5h",
  usedPercent: 40,
  remainingPercent: 60,
  status: "ok",
  ...overrides,
});

const snapshot = {
  providerId: "claude",
  providerKind: "claude",
  providerName: "Claude",
  status: "ok",
  source: "stream",
  windows: [window({ resetsAt: "2026-12-07T20:00:00.000Z", windowMinutes: 300 })],
  updatedAt: "2026-12-07T18:00:00.000Z",
};

describe("ProviderUsageLimitSnapshot", () => {
  it("decodes a snapshot with 5h window details", () => {
    const decoded = Schema.decodeUnknownSync(ProviderUsageLimitSnapshot)(snapshot);

    expect(decoded.windows[0]?.label).toBe("5h");
    expect(decoded.windows[0]?.resetsAt).toBe("2026-12-07T20:00:00.000Z");
  });

  it("rejects a used percentage above 100", () => {
    const invalid = { ...snapshot, windows: [window({ usedPercent: 120 })] };

    expect(() => Schema.decodeUnknownSync(ProviderUsageLimitSnapshot)(invalid)).toThrow();
  });

  it("rejects an unknown status", () => {
    expect(() =>
      Schema.decodeUnknownSync(ProviderUsageLimitSnapshot)({ ...snapshot, status: "throttled" }),
    ).toThrow();
  });

  it("decodes as a usageLimits.updated push event", () => {
    const event = Schema.decodeUnknownSync(ServerPushEvent)({
      kind: "usageLimits.updated",
      snapshot,
    });

    expect(event.kind).toBe("usageLimits.updated");
  });
});

describe("usage limit status", () => {
  it("marks a window warning at 80% and exhausted at 100%", () => {
    expect(usageLimitWindowStatus(79.9)).toBe("ok");
    expect(usageLimitWindowStatus(80)).toBe("warning");
    expect(usageLimitWindowStatus(100)).toBe("exhausted");
  });

  it("reports the worst window, or unavailable with none", () => {
    expect(worstUsageLimitStatus([])).toBe("unavailable");
    expect(worstUsageLimitStatus([window(), window({ id: "seven_day", status: "warning" })])).toBe(
      "warning",
    );
  });

  it("clears a window whose reset time has passed", () => {
    const expired = window({ usedPercent: 100, remainingPercent: 0, status: "exhausted" });
    const settled = settleUsageLimitWindow(
      { ...expired, resetsAt: "2026-12-07T10:00:00.000Z" },
      Date.parse("2026-12-07T11:00:00.000Z"),
    );

    expect(settled).toMatchObject({ usedPercent: 0, remainingPercent: 100, status: "ok" });
    expect(settled.resetsAt).toBeUndefined();
  });

  it("keeps a window whose reset is still ahead", () => {
    const live = window({ resetsAt: "2026-12-07T12:00:00.000Z" });

    expect(settleUsageLimitWindow(live, Date.parse("2026-12-07T11:00:00.000Z"))).toBe(live);
  });

  it("applies a model-scoped window only to matching model ids", () => {
    const opusOnly = window({ models: ["opus"] });

    expect(windowLimitsModel(opusOnly, "claude-opus-5-5")).toBe(true);
    expect(windowLimitsModel(opusOnly, "claude-sonnet-5-5")).toBe(false);
    expect(windowLimitsModel(window(), "anything")).toBe(true);
  });
});
