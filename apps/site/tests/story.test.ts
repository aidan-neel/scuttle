import { describe, expect, test } from "bun:test";

import { BEATS, DEMO_STORY, INITIAL, PROMPT } from "../src/lib/demo/story.ts";
import type { DemoState } from "../src/lib/demo/story.ts";
import { runSteps, Stopped } from "../src/lib/stageshow/runner.ts";
import type { RunnerHost } from "../src/lib/stageshow/runner.ts";
import { beatsOf, posterOf, stateAtBeat, storyDuration } from "../src/lib/stageshow/timeline.ts";
import type { Point } from "../src/lib/stageshow/timeline.ts";

const fakeHost = () => {
  let now = 0;
  let state = DEMO_STORY.initial;
  let cursor: Point = { x: 0, y: 0 };
  const marks: { beat: string; at: number }[] = [];
  const drafts: string[] = [];
  const host: RunnerHost<DemoState> = {
    mark: (beat) => marks.push({ at: now, beat }),
    place: (point) => {
      cursor = point;
    },
    position: () => cursor,
    press: () => undefined,
    resolve: () => ({ x: 100, y: 100 }),
    sleep: async (ms) => {
      now += ms;
    },
    tween: async (ms, frame) => {
      frame(0);
      frame(1);
      now += ms;
    },
    update: (next) => {
      state = next(state);
      drafts.push(state.draft);
    },
  };
  return { drafts, host, marks, now: () => now, state: () => state };
};

describe("demo story", () => {
  test("runs between 12 and 16 seconds", () => {
    const ms = storyDuration(DEMO_STORY.steps);
    expect(ms).toBeGreaterThanOrEqual(12_000);
    expect(ms).toBeLessThanOrEqual(16_000);
  });

  test("marks every beat once, in story order", () => {
    expect(beatsOf(DEMO_STORY.steps)).toEqual([...BEATS]);
  });

  test("uses the payoff frame as the poster: thread open, side pane open, all checks passed", () => {
    const poster = posterOf(DEMO_STORY);
    expect(poster.view).toBe("thread");
    expect(poster.pane).toBe(true);
    expect(poster.checksPassed).toBe(true);
    expect(poster.working).toBe(false);
    expect(poster.draft).toBe("");
  });

  test("starts on an empty home screen", () => {
    expect(stateAtBeat(DEMO_STORY, "home")).toEqual(INITIAL);
  });

  test("returns to the initial state at the end so the loop has no jump", () => {
    expect(stateAtBeat(DEMO_STORY, null)).toEqual(INITIAL);
  });

  test("rejects a beat the story does not mark", () => {
    expect(() => stateAtBeat(DEMO_STORY, "missing")).toThrow('no "missing" mark');
  });
});

describe("runSteps", () => {
  test("spends exactly the story duration and ends on the initial state", async () => {
    const fake = fakeHost();
    await runSteps(DEMO_STORY.steps, fake.host, new AbortController().signal);
    expect(fake.now()).toBe(storyDuration(DEMO_STORY.steps));
    expect(fake.state()).toEqual(INITIAL);
    expect(fake.marks.map((mark) => mark.beat)).toEqual([...BEATS]);
  });

  test("types the prompt one character at a time", async () => {
    const fake = fakeHost();
    await runSteps(DEMO_STORY.steps, fake.host, new AbortController().signal);
    expect(fake.drafts).toContain(PROMPT.slice(0, 1));
    expect(fake.drafts).toContain(PROMPT);
  });

  test("stops with Stopped when the signal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      runSteps(DEMO_STORY.steps, fakeHost().host, controller.signal),
    ).rejects.toBeInstanceOf(Stopped);
  });
});
