import { describe, expect, it } from "bun:test";
import type { PreviewTab } from "@scuttle/contracts";
import { PreviewTabId } from "@scuttle/shared/ids";
import {
  actionEvent,
  browserDriver,
  describeEvent,
  EMPTY_ACTIVITY,
  recordActivity,
  tabEvents,
} from "../../../src/components/preview/browserActivity.ts";

const AT = "2026-12-07T10:42:00.000Z";
const LATER = "2026-12-07T10:42:02.000Z";
const MUCH_LATER = "2026-12-07T10:43:00.000Z";

const tab = (overrides: Partial<PreviewTab> = {}): PreviewTab => ({
  id: PreviewTabId.make("tab-1"),
  url: "http://localhost:5173/login",
  title: "Sign in",
  loading: false,
  width: 1024,
  height: 768,
  mobile: false,
  colorScheme: "system",
  consoleErrorCount: 0,
  networkErrorCount: 0,
  revision: 1,
  updatedAt: AT,
  ...overrides,
});

describe("tabEvents", () => {
  it("logs a new tab as opened at its address", () => {
    expect(tabEvents(undefined, tab())).toEqual([{ kind: "opened", url: "localhost:5173/login" }]);
  });

  it("logs navigation, the end of a load, a resize, and an appearance switch", () => {
    const before = tab({ loading: true });
    const after = tab({
      url: "http://localhost:5173/threads",
      title: "Threads",
      width: 390,
      height: 844,
      colorScheme: "dark",
      revision: 2,
    });
    expect(tabEvents(before, after)).toEqual([
      { kind: "navigated", url: "localhost:5173/threads" },
      { kind: "loaded", url: "localhost:5173/threads", title: "Threads" },
      { kind: "viewport", width: 390, height: 844 },
      { kind: "appearance", scheme: "dark" },
    ]);
  });

  it("logs errors only when the page reports more of them", () => {
    expect(
      tabEvents(tab(), tab({ consoleErrorCount: 1, networkErrorCount: 1, revision: 2 })),
    ).toEqual([{ kind: "errors", count: 2 }]);
    expect(tabEvents(tab({ consoleErrorCount: 2 }), tab({ revision: 2 }))).toEqual([]);
  });

  it("ignores a stale update that arrives after a newer one", () => {
    expect(tabEvents(tab({ revision: 5 }), tab({ url: "http://localhost:5173/old" }))).toEqual([]);
  });
});

describe("recordActivity", () => {
  it("numbers each entry and stamps it with the time given", () => {
    const log = recordActivity(EMPTY_ACTIVITY, tabEvents(undefined, tab()), AT);
    expect(log.entries).toEqual([
      { id: 0, at: AT, event: { kind: "opened", url: "localhost:5173/login" } },
    ]);
    expect(log.nextId).toBe(1);
  });

  it("folds a burst of typing or scrolling into one entry", () => {
    let log = recordActivity(EMPTY_ACTIVITY, [{ kind: "type", characters: 4 }], AT);
    log = recordActivity(log, [{ kind: "type", characters: 3 }], LATER);
    log = recordActivity(log, [{ kind: "scroll", deltaY: 120 }], LATER);
    log = recordActivity(log, [{ kind: "scroll", deltaY: 80 }], LATER);
    expect(log.entries.map((entry) => entry.event)).toEqual([
      { kind: "type", characters: 7 },
      { kind: "scroll", deltaY: 200 },
    ]);
  });

  it("starts a new entry once a burst has gone quiet", () => {
    let log = recordActivity(EMPTY_ACTIVITY, [{ kind: "type", characters: 4 }], AT);
    log = recordActivity(log, [{ kind: "type", characters: 3 }], MUCH_LATER);
    expect(log.entries).toHaveLength(2);
  });

  it("keeps only the most recent entries", () => {
    let log = EMPTY_ACTIVITY;
    for (let i = 0; i < 80; i += 1) log = recordActivity(log, [{ kind: "press", key: "Tab" }], AT);
    expect(log.entries).toHaveLength(60);
    expect(log.entries[0]?.id).toBe(20);
  });
});

describe("actionEvent", () => {
  it("records what the user did without the text they typed", () => {
    expect(actionEvent({ kind: "click", x: 10, y: 20 })).toEqual({ kind: "click", x: 10, y: 20 });
    expect(actionEvent({ kind: "type", value: "hunter2" })).toEqual({
      kind: "type",
      characters: 7,
    });
    expect(actionEvent({ kind: "press", key: "Enter" })).toEqual({ kind: "press", key: "Enter" });
    expect(actionEvent({ kind: "scroll", deltaY: -40 })).toEqual({ kind: "scroll", deltaY: -40 });
    expect(actionEvent({ kind: "hover", x: 1, y: 1 })).toBeNull();
  });

  it("describes typing by length only", () => {
    expect(describeEvent({ kind: "type", characters: 7 })).toEqual({
      verb: "You typed",
      subject: "7 characters",
      detail: null,
    });
  });
});

describe("browserDriver", () => {
  it("puts the user in control after a takeover, even while the agent runs", () => {
    expect(browserDriver("Builder", true, true)).toEqual({ kind: "you" });
  });

  it("names the agent while it runs and calls it idle otherwise", () => {
    expect(browserDriver("Builder", true, false)).toEqual({ kind: "agent", name: "Builder" });
    expect(browserDriver("Builder", false, false)).toEqual({ kind: "idle", name: "Builder" });
  });
});
