import { describe, expect, test } from "bun:test";
import { createLiveClock } from "../../src/lib/liveClock.ts";

const fakeHost = () => {
  let hidden = false;
  const listeners = new Set<() => void>();
  return {
    host: {
      now: () => 1_000_500,
      hidden: () => hidden,
      onVisibilityChange: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    setHidden: (value: boolean) => {
      hidden = value;
      for (const listener of listeners) listener();
    },
    watchers: () => listeners.size,
  };
};

describe("createLiveClock", () => {
  test("schedules nothing until a timer subscribes", () => {
    const clock = createLiveClock(fakeHost().host);
    expect(clock.running()).toBe(false);
    expect(clock.now()).toBe(1_000_000);
  });

  test("counts whole minutes when it ticks once a minute", () => {
    expect(createLiveClock(fakeHost().host, 60_000).now()).toBe(960_000);
  });

  test("runs while subscribed and stops, unwatching visibility, after the last unsubscribe", () => {
    const fake = fakeHost();
    const clock = createLiveClock(fake.host);
    const first = clock.subscribe(() => undefined);
    const second = clock.subscribe(() => undefined);
    expect(clock.running()).toBe(true);
    first();
    expect(clock.running()).toBe(true);
    second();
    expect(clock.running()).toBe(false);
    expect(fake.watchers()).toBe(0);
  });

  test("pauses while the page is hidden and resumes when it shows again", () => {
    const fake = fakeHost();
    const clock = createLiveClock(fake.host);
    const stop = clock.subscribe(() => undefined);
    fake.setHidden(true);
    expect(clock.running()).toBe(false);
    fake.setHidden(false);
    expect(clock.running()).toBe(true);
    stop();
  });
});
