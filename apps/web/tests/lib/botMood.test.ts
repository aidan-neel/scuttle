import { describe, expect, test } from "bun:test";
import type { ActivityItem, Thread } from "@scuttle/contracts";
import { ActivityId, ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import {
  BOT_IDLE_ROUTINES,
  BOT_MOODS,
  botIdlePersonality,
  botMoodFor,
  celebratesAfter,
} from "@/lib/botMood.ts";
import { makeThread, makeTurn, TEST_TIME } from "../support/workspaceFixtures.ts";

const running = (phase: "thinking" | "working"): Thread =>
  makeThread("thread-1", { status: { kind: "running", startedAt: TEST_TIME, phase } });

const activity = (status: ActivityItem["status"]): ActivityItem => ({
  id: ActivityId.make("activity-1"),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "command",
  label: "Ran tests",
  activeLabel: "Running tests",
  status,
  startedAt: TEST_TIME,
});

const WORKING = { kind: "working", activeDelegations: 0 } as const;

describe("botMoodFor", () => {
  test("looks curious while the model is still thinking", () => {
    const silentTurn = makeTurn("thread-1", "turn-1");

    expect(botMoodFor({ status: WORKING, thread: running("thinking") })).toBe("thinking");
    expect(botMoodFor({ status: WORKING, thread: running("thinking"), lastTurn: silentTurn })).toBe(
      "thinking",
    );
  });

  test("bobs as soon as reply text streams, even before the first tool call", () => {
    const replyTurn = makeTurn("thread-1", "turn-1", { assistantMessage: "Sure, looking" });

    expect(botMoodFor({ status: WORKING, thread: running("thinking"), lastTurn: replyTurn })).toBe(
      "streaming",
    );
  });

  test("hops while a tool runs and bobs while the reply streams", () => {
    const thread = running("working");
    const toolTurn = makeTurn("thread-1", "turn-1", {
      assistantMessage: "Checking",
      activities: [activity("running")],
    });
    const replyTurn = makeTurn("thread-1", "turn-1", {
      assistantMessage: "Here is the fix",
      activities: [activity("completed")],
    });

    expect(botMoodFor({ status: WORKING, thread, lastTurn: toolTurn })).toBe("working");
    expect(botMoodFor({ status: WORKING, thread, lastTurn: replyTurn })).toBe("streaming");
  });

  test("works when only delegated workers are active", () => {
    const status = { kind: "working", activeDelegations: 2 } as const;

    expect(botMoodFor({ status, thread: makeThread("thread-1") })).toBe("working");
  });

  test("waits on input, worries on errors, and sleeps after an interrupted turn", () => {
    const thread = makeThread("thread-1", {
      status: { kind: "needs-input", approvalId: ApprovalId.make("approval-1") },
    });
    const stopped = makeTurn("thread-1", "turn-1", { status: "interrupted" });

    expect(botMoodFor({ status: { kind: "needs-input" }, thread })).toBe("waiting");
    expect(botMoodFor({ status: { kind: "error" } })).toBe("error");
    expect(botMoodFor({ status: { kind: "idle" }, lastTurn: stopped })).toBe("sleeping");
    expect(botMoodFor({ status: { kind: "idle" } })).toBe("idle");
  });
});

describe("celebratesAfter", () => {
  test("celebrates only when a busy bot settles back to idle", () => {
    for (const previous of BOT_MOODS) {
      const busy = previous === "thinking" || previous === "working" || previous === "streaming";
      expect(celebratesAfter(previous, "idle")).toBe(busy);
      expect(celebratesAfter(previous, "error")).toBe(false);
    }
  });
});

describe("botIdlePersonality", () => {
  const seeds = Array.from({ length: 48 }, (_, index) => `agent-${index}`);

  test("returns the same idle personality for the same bot every time", () => {
    for (const seed of seeds) {
      expect(botIdlePersonality(seed)).toEqual(botIdlePersonality(seed));
    }
  });

  test("spreads sibling bots across every routine, cycle length, and phase", () => {
    const personalities = seeds.map(botIdlePersonality);

    expect(new Set(personalities.map((p) => p.routine))).toEqual(new Set(BOT_IDLE_ROUTINES));
    expect(new Set(personalities.map((p) => p.cycleMs)).size).toBeGreaterThan(4);
    expect(new Set(personalities.map((p) => p.blinkMs)).size).toBeGreaterThan(4);
    expect(new Set(personalities.map((p) => p.phase)).size).toBeGreaterThan(40);
  });

  test("keeps cycles slow enough to read as calm and blinks off the cycle beat", () => {
    for (const { cycleMs, blinkMs, phase } of seeds.map(botIdlePersonality)) {
      expect(cycleMs).toBeGreaterThanOrEqual(8_000);
      expect(cycleMs).toBeLessThanOrEqual(12_000);
      expect(blinkMs).toBeGreaterThanOrEqual(4_300);
      expect(blinkMs).toBeLessThan(cycleMs);
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(1);
    }
  });
});
