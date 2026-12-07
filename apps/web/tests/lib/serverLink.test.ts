import { describe, expect, test } from "bun:test";
import { createServerLink, OFFLINE_AFTER_MS } from "../../src/lib/serverLink.ts";

const manualTimers = () => {
  const pending = new Map<number, { readonly run: () => void; readonly ms: number }>();
  let nextId = 1;

  return {
    setTimer: (run: () => void, ms: number) => {
      const id = nextId++;
      pending.set(id, { run, ms });
      return () => pending.delete(id);
    },
    fire: () => {
      const timers = [...pending.values()];
      pending.clear();
      for (const timer of timers) timer.run();
    },
    pending: () => [...pending.values()].map((timer) => timer.ms),
  };
};

describe("createServerLink", () => {
  test("starts online", () => {
    expect(createServerLink(manualTimers().setTimer).isOnline()).toBe(true);
  });

  test("goes offline only after the socket stays closed past the grace window", () => {
    const timers = manualTimers();
    const link = createServerLink(timers.setTimer);
    let changes = 0;
    link.subscribe(() => {
      changes += 1;
    });

    link.closed();
    link.closed();
    expect(timers.pending()).toEqual([OFFLINE_AFTER_MS]);
    expect(link.isOnline()).toBe(true);

    timers.fire();
    expect(link.isOnline()).toBe(false);
    expect(changes).toBe(1);
  });

  test("ignores a blip: a reopen inside the window never flashes offline", () => {
    const timers = manualTimers();
    const link = createServerLink(timers.setTimer);
    let changes = 0;
    link.subscribe(() => {
      changes += 1;
    });

    link.closed();
    link.opened();
    timers.fire();

    expect(link.isOnline()).toBe(true);
    expect(timers.pending()).toEqual([]);
    expect(changes).toBe(0);
  });

  test("comes back online as soon as the socket reopens", () => {
    const timers = manualTimers();
    const link = createServerLink(timers.setTimer);

    link.closed();
    timers.fire();
    link.opened();

    expect(link.isOnline()).toBe(true);
  });
});
