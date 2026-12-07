import { describe, expect, it } from "bun:test";
import { parseAntigravityQuotaSummary } from "../../../src/services/usage/limits/antigravityLimits.ts";
import {
  parseClaudeOauthUsage,
  parseClaudeRateLimitEvent,
} from "../../../src/services/usage/limits/claudeLimits.ts";
import {
  latestRolloutRateLimits,
  parseCodexRateLimitNotification,
  parseCodexRateLimits,
} from "../../../src/services/usage/limits/codexLimits.ts";

const RESET_EPOCH = 1_796_675_460;
const RESET_ISO = new Date(RESET_EPOCH * 1000).toISOString();

describe("Claude rate limits", () => {
  it("reads a stream-json rate_limit_event as a 5h window", () => {
    const windows = parseClaudeRateLimitEvent({
      type: "rate_limit_event",
      rate_limit_info: {
        status: "allowed_warning",
        rateLimitType: "five_hour",
        utilization: 0.82,
        resetsAt: RESET_EPOCH,
      },
    });

    expect(windows).toEqual([
      {
        id: "five_hour",
        kind: "session",
        label: "5h",
        usedPercent: 82,
        remainingPercent: 18,
        status: "warning",
        resetsAt: RESET_ISO,
        windowMinutes: 300,
      },
    ]);
  });

  it("treats a rejected event without utilization as exhausted", () => {
    const windows = parseClaudeRateLimitEvent({
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", rateLimitType: "seven_day" },
    });

    expect(windows?.[0]).toMatchObject({ label: "7d", usedPercent: 100, status: "exhausted" });
  });

  it("ignores allowed events without utilization and unknown buckets", () => {
    expect(
      parseClaudeRateLimitEvent({
        type: "rate_limit_event",
        rate_limit_info: { status: "allowed", rateLimitType: "five_hour" },
      }),
    ).toBeUndefined();
    expect(
      parseClaudeRateLimitEvent({
        type: "rate_limit_event",
        rate_limit_info: { rateLimitType: "overage", utilization: 0.5 },
      }),
    ).toBeUndefined();
    expect(parseClaudeRateLimitEvent({ type: "result" })).toBeUndefined();
  });

  it("reads OAuth usage percentages and scopes model-only weekly windows", () => {
    const windows = parseClaudeOauthUsage({
      five_hour: { utilization: 12.5, resets_at: "2026-12-07T20:00:00+00:00" },
      seven_day: { utilization: 96, resets_at: null },
      seven_day_opus: { utilization: 40 },
      seven_day_sonnet: null,
    });

    expect(windows.map((window) => [window.label, window.usedPercent, window.status])).toEqual([
      ["5h", 12.5, "ok"],
      ["7d", 96, "warning"],
      ["7d · Opus", 40, "ok"],
    ]);
    expect(windows[0]?.resetsAt).toBe("2026-12-07T20:00:00.000Z");
    expect(windows[2]?.models).toEqual(["opus"]);
  });

  it("returns no windows for a malformed OAuth body", () => {
    expect(parseClaudeOauthUsage("nope")).toEqual([]);
    expect(parseClaudeOauthUsage({ five_hour: { utilization: "high" } })).toEqual([]);
  });
});

describe("Codex rate limits", () => {
  it("reads an app-server account/rateLimits/updated notification", () => {
    const windows = parseCodexRateLimitNotification("account/rateLimits/updated", {
      rateLimits: {
        limitId: "codex",
        primary: { usedPercent: 76, windowDurationMins: 300, resetsAt: RESET_EPOCH },
        secondary: { usedPercent: 31, windowDurationMins: 10080, resetsAt: null },
      },
    });

    expect(windows?.map((window) => [window.id, window.label, window.usedPercent])).toEqual([
      ["primary", "5h", 76],
      ["secondary", "7d", 31],
    ]);
    expect(windows?.[0]?.resetsAt).toBe(RESET_ISO);
  });

  it("ignores other notifications and model-specific snapshots", () => {
    expect(parseCodexRateLimitNotification("turn/completed", {})).toBeUndefined();
    expect(
      parseCodexRateLimits({ limitId: "premium", primary: { usedPercent: 10 } }),
    ).toBeUndefined();
  });

  it("falls back to plan defaults when window lengths are missing", () => {
    const paid = parseCodexRateLimits({
      primary: { usedPercent: 5 },
      secondary: { usedPercent: 6 },
    });
    const free = parseCodexRateLimits({ plan_type: "free", primary: { used_percent: 5 } });

    expect(paid?.map((window) => window.label)).toEqual(["5h", "7d"]);
    expect(free?.[0]).toMatchObject({ label: "30d", kind: "monthly" });
  });

  it("finds the newest codex snapshot in a rollout tail", () => {
    const line = (limitId: string, used: number) =>
      JSON.stringify({
        type: "event_msg",
        payload: {
          type: "token_count",
          rate_limits: {
            limit_id: limitId,
            primary: { used_percent: used, window_minutes: 300, resets_at: RESET_EPOCH },
            secondary: null,
          },
        },
      });
    const text = [line("codex", 20), line("codex", 64), line("premium", 99), "{partial"].join("\n");

    expect(latestRolloutRateLimits(text)?.[0]?.usedPercent).toBe(64);
    expect(latestRolloutRateLimits("not json\n")).toBeUndefined();
  });
});

describe("Antigravity quota summary", () => {
  it("maps 5h and weekly buckets to labeled windows scoped by model family", () => {
    const windows = parseAntigravityQuotaSummary({
      groups: [
        {
          displayName: "Gemini",
          buckets: [
            {
              bucketId: "gemini-5h",
              window: "5h",
              remainingFraction: 0.1,
              resetTime: "2026-12-07T21:00:00Z",
            },
            { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0.75 },
            { bucketId: "gemini-off", window: "5h", remainingFraction: 0, disabled: true },
          ],
        },
        {
          displayName: "Partner models",
          buckets: [{ bucketId: "3p-weekly", window: "weekly", remainingFraction: 1 }],
        },
      ],
    });

    expect(windows.map((window) => [window.label, Math.round(window.usedPercent)])).toEqual([
      ["5h · Gemini", 90],
      ["7d · Gemini", 25],
      ["7d · Claude & GPT", 0],
    ]);
    expect(windows[0]?.status).toBe("warning");
    expect(windows[2]?.models).toEqual(["claude", "gpt"]);
  });

  it("returns no windows for an unexpected body", () => {
    expect(parseAntigravityQuotaSummary({ groups: "x" })).toEqual([]);
  });
});
