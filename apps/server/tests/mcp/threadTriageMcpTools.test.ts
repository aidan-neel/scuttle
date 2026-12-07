import { describe, expect, it } from "bun:test";
import { type OrganizeThreadInput, resolveSnoozePreset } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { dispatchThreadTriageMcpTool } from "../../src/mcp/threadTriageMcpTools.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { makeOrchestrationHarness, session } from "../support/threadOrchestrationHarness.ts";

const NOW = new Date(2026, 11, 9, 15, 30);

const makeTriage = () => {
  const calls: Array<[string, OrganizeThreadInput]> = [];
  const caller = readThreadById(makeOrchestrationHarness().db, session.threadId)!;
  return {
    calls,
    triage: {
      organize: (threadId: ThreadId, input: OrganizeThreadInput) =>
        Effect.sync(() => {
          calls.push([threadId, input]);
          return { ...caller, id: threadId, pinnedAt: "2026-12-09T00:00:00.000Z" };
        }),
    },
  };
};

describe("resolveSnoozePreset", () => {
  it("resolves hour presets from now and day presets to 9am local", () => {
    expect(resolveSnoozePreset("1h", NOW).getTime() - NOW.getTime()).toBe(3_600_000);
    expect(resolveSnoozePreset("tomorrow", NOW)).toEqual(new Date(2026, 11, 10, 9, 0));
    expect(resolveSnoozePreset("next_week", NOW)).toEqual(new Date(2026, 11, 14, 9, 0));
  });

  it("skips to the following Monday when today is Monday", () => {
    expect(resolveSnoozePreset("next_week", new Date(2026, 11, 7, 8, 0))).toEqual(
      new Date(2026, 11, 14, 9, 0),
    );
  });
});

describe("scuttle_thread_organize", () => {
  it("organizes the caller's own thread when threadId is omitted", async () => {
    const { triage, calls } = makeTriage();
    const result = await dispatchThreadTriageMcpTool(
      "scuttle_thread_organize",
      { action: "pin" },
      session,
      triage,
    );

    expect(calls).toEqual([[session.threadId, { action: "pin" }]]);
    expect(result).toMatchObject({ action: "pin", pinnedAt: "2026-12-09T00:00:00.000Z" });
  });

  it("turns a snooze preset into a wake time and keeps the wake message", async () => {
    const { triage, calls } = makeTriage();
    await dispatchThreadTriageMcpTool(
      "scuttle_thread_organize",
      { threadId: "t2", action: "snooze", preset: "tomorrow", wakeMessage: "Resume" },
      session,
      triage,
      () => NOW,
    );

    expect(calls[0]).toEqual([
      ThreadId.make("t2"),
      {
        action: "snooze",
        snoozedUntil: new Date(2026, 11, 10, 9, 0).toISOString(),
        wakeMessage: "Resume",
      },
    ]);
  });

  it("asks for a wake time when a snooze has none", async () => {
    const { triage } = makeTriage();
    await expect(
      dispatchThreadTriageMcpTool("scuttle_thread_organize", { action: "snooze" }, session, triage),
    ).rejects.toThrow("snoozedUntil");
  });
});
