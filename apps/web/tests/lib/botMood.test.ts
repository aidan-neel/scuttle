import { describe, expect, test } from "bun:test";
import type { ActivityItem, LiveActivity, Thread, ThreadLive } from "@scuttle/contracts";
import { ActivityId, ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import {
  BOT_IDLE_ROUTINES,
  BOT_MOODS,
  botCueFor,
  botIdlePersonality,
  botMoodFor,
  celebratesAfter,
  liveMoodFor,
} from "@/lib/botMood.ts";
import { makeThread, makeTurn, TEST_TIME } from "../support/workspaceFixtures.ts";

const running = (phase: "thinking" | "working"): Thread =>
  makeThread("thread-1", { status: { kind: "running", startedAt: TEST_TIME, phase } });

const activity = (
  status: ActivityItem["status"],
  kind: ActivityItem["kind"] = "command",
): ActivityItem => ({
  id: ActivityId.make("activity-1"),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind,
  label: "Ran tests",
  activeLabel: "Running tests",
  status,
  startedAt: TEST_TIME,
});

const WORKING = { kind: "working", activeDelegations: 0 } as const;

const liveOf = (activity: LiveActivity): ThreadLive => ({
  threadId: ThreadId.make("thread-1"),
  turnStartedAt: TEST_TIME,
  roundStartedAt: TEST_TIME,
  activity,
});

const liveTool = (activityKind: "command" | "compaction") =>
  liveOf({
    kind: "tool",
    since: TEST_TIME,
    activityId: ActivityId.make("activity-1"),
    activityKind,
    phrase: activityKind === "compaction" ? "Compacting context" : "Running tests",
  });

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

    expect(botMoodFor({ status: { kind: "needs-input", needsYou: 1 }, thread })).toBe("waiting");
    expect(botMoodFor({ status: { kind: "error" } })).toBe("error");
    expect(botMoodFor({ status: { kind: "idle" }, lastTurn: stopped })).toBe("sleeping");
    expect(botMoodFor({ status: { kind: "idle" } })).toBe("idle");
  });
});

describe("botMoodFor live steps", () => {
  test("reads the live step: thinking, writing, a tool, compaction, or a blocking ask", () => {
    const thread = running("working");
    const blocked = liveOf({
      kind: "blocked",
      since: TEST_TIME,
      approvalId: ApprovalId.make("approval-1"),
      approvalKind: "permission",
      phrase: "Wants to run rm",
    });

    expect(
      botMoodFor({ status: WORKING, thread, live: liveOf({ kind: "thinking", since: TEST_TIME }) }),
    ).toBe("thinking");
    expect(
      botMoodFor({ status: WORKING, thread, live: liveOf({ kind: "writing", since: TEST_TIME }) }),
    ).toBe("streaming");
    expect(botMoodFor({ status: WORKING, thread, live: liveTool("command") })).toBe("working");
    expect(botMoodFor({ status: WORKING, thread, live: liveTool("compaction") })).toBe(
      "compacting",
    );
    expect(botMoodFor({ status: WORKING, thread, live: blocked })).toBe("waiting");
  });

  test("falls back to the thread phase once the live step has settled", () => {
    const settled = liveOf({ kind: "settled", since: TEST_TIME, outcome: "done", workedMs: 4_000 });

    expect(liveMoodFor(settled)).toBeNull();
    expect(liveMoodFor(undefined)).toBeNull();
    expect(botMoodFor({ status: WORKING, thread: running("thinking"), live: settled })).toBe(
      "thinking",
    );
  });

  test("compacts while a compaction activity runs or a manual compaction is in flight", () => {
    const compactingTurn = makeTurn("thread-1", "turn-1", {
      activities: [activity("running", "compaction")],
    });

    expect(
      botMoodFor({ status: WORKING, thread: running("working"), lastTurn: compactingTurn }),
    ).toBe("compacting");
    expect(botMoodFor({ status: { kind: "idle" }, compacting: true })).toBe("compacting");
    expect(botMoodFor({ status: WORKING, thread: running("thinking"), compacting: true })).toBe(
      "compacting",
    );
  });

  test("goes offline over every other state while the server is unreachable", () => {
    for (const status of [
      WORKING,
      { kind: "needs-input", needsYou: 1 },
      { kind: "error" },
      { kind: "idle" },
    ] as const) {
      expect(botMoodFor({ status, online: false })).toBe("offline");
    }
  });

  test("lets a waiting ask or an error win over a manual compaction", () => {
    expect(botMoodFor({ status: { kind: "needs-input", needsYou: 1 }, compacting: true })).toBe(
      "waiting",
    );
    expect(botMoodFor({ status: { kind: "error" }, compacting: true })).toBe("error");
  });
});

describe("botCueFor", () => {
  test("badges only the states that ask the user to look", () => {
    expect(botCueFor("waiting")).toBe("attention");
    expect(botCueFor("error")).toBe("danger");
    expect(botCueFor("happy")).toBe("done");
    expect(botCueFor("offline")).toBe("offline");
    for (const mood of [
      "idle",
      "thinking",
      "working",
      "streaming",
      "compacting",
      "sleeping",
    ] as const) {
      expect(botCueFor(mood)).toBeNull();
    }
  });

  test("gives needs-you, error, done and offline four different badges", () => {
    const cues = BOT_MOODS.map(botCueFor).filter((cue) => cue !== null);

    expect(new Set(cues).size).toBe(4);
  });
});

describe("celebratesAfter", () => {
  test("celebrates only when a busy bot settles back to idle", () => {
    for (const previous of BOT_MOODS) {
      const busy = ["thinking", "working", "streaming", "compacting"].includes(previous);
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

  test("spreads sibling bots across every routine and phase", () => {
    const personalities = seeds.map(botIdlePersonality);

    expect(new Set(personalities.map((p) => p.routine))).toEqual(new Set(BOT_IDLE_ROUTINES));
    expect(new Set(personalities.map((p) => p.phase)).size).toBeGreaterThan(40);
    for (const { phase } of personalities) {
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(1);
    }
  });
});
