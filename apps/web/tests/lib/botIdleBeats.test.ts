import { describe, expect, test } from "bun:test";
import {
  BOT_IDLE_BEAT_MS,
  type BotIdleBeat,
  createIdleBeatScheduler,
  IDLE_BEAT_MAX_GAP_MS,
  IDLE_BEAT_MIN_GAP_MS,
  type IdleBeatTarget,
  idleBeatFor,
  idleBeatGapMs,
  pickOne,
} from "@/lib/botIdleBeats.ts";
import type { BotIdleRoutine } from "@/lib/botMood.ts";
import { fakeClock } from "../support/fakeClock.ts";

const recorder = (routine: BotIdleRoutine) => {
  const beats: Array<BotIdleBeat | "stop"> = [];
  const target: IdleBeatTarget = {
    routine,
    play: (beat) => beats.push(beat),
    stop: () => beats.push("stop"),
  };

  return { target, beats };
};

describe("idle beat decisions", () => {
  test("waits between six and twelve seconds before the next beat", () => {
    expect(idleBeatGapMs(0)).toBe(IDLE_BEAT_MIN_GAP_MS);
    expect(idleBeatGapMs(0.999_999)).toBe(IDLE_BEAT_MAX_GAP_MS);
    expect(IDLE_BEAT_MIN_GAP_MS).toBe(6_000);
    expect(IDLE_BEAT_MAX_GAP_MS).toBe(12_000);
  });

  test("mixes plain blinks in with each bot's own routine", () => {
    expect(idleBeatFor("peek", 0.1)).toBe("blink");
    expect(idleBeatFor("peek", 0.9)).toBe("peek");
    expect(idleBeatFor("stretch", 0.9)).toBe("stretch");
  });

  test("keeps every beat brief", () => {
    for (const ms of Object.values(BOT_IDLE_BEAT_MS)) {
      expect(ms).toBeGreaterThanOrEqual(1_200);
      expect(ms).toBeLessThanOrEqual(2_200);
    }
  });

  test("picks one item for any roll and nothing from an empty list", () => {
    expect(pickOne(["a", "b"], 0)).toBe("a");
    expect(pickOne(["a", "b"], 0.999)).toBe("b");
    expect(pickOne(["a", "b"], 1)).toBe("b");
    expect(pickOne([], 0.5)).toBeUndefined();
  });
});

describe("createIdleBeatScheduler", () => {
  test("plays one beat on one bot, then clears it when the beat ends", () => {
    const fake = fakeClock([0.5, 0, 0.9]);
    const first = recorder("look");
    const second = recorder("peek");
    const scheduler = createIdleBeatScheduler({
      clock: fake.clock,
      targets: () => [first.target, second.target],
    });

    scheduler.resume();
    fake.advance(8_999);
    expect(first.beats).toEqual([]);

    fake.advance(1);
    expect(first.beats).toEqual(["look"]);
    expect(second.beats).toEqual([]);

    fake.advance(BOT_IDLE_BEAT_MS.look);
    expect(first.beats).toEqual(["look", "stop"]);
    expect(fake.pending()).toBe(1);
  });

  test("keeps a single timer no matter how often it resumes", () => {
    const fake = fakeClock();
    const scheduler = createIdleBeatScheduler({ clock: fake.clock, targets: () => [] });

    scheduler.resume();
    scheduler.resume();
    scheduler.resume();

    expect(fake.pending()).toBe(1);
  });

  test("waits again when no bot is in view", () => {
    const fake = fakeClock();
    const scheduler = createIdleBeatScheduler({ clock: fake.clock, targets: () => [] });

    scheduler.resume();
    fake.advance(60_000);

    expect(fake.pending()).toBe(1);
  });

  test("stops a beat mid-play and arms nothing while paused", () => {
    const fake = fakeClock([0.5, 0, 0.9]);
    const bot = recorder("stretch");
    const scheduler = createIdleBeatScheduler({ clock: fake.clock, targets: () => [bot.target] });

    scheduler.resume();
    fake.advance(9_500);
    scheduler.pause();
    fake.advance(60_000);

    expect(bot.beats).toEqual(["stretch", "stop"]);
    expect(fake.pending()).toBe(0);
  });
});
