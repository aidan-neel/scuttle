import { afterEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import {
  markAnchorReserve,
  markQuietEnd,
  QUIET_END,
  QUIET_SETTLE_MS,
} from "../../../src/components/thread/endRoom.ts";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

const CARD_PX = 331;
const MAX_DRAIN_STEP_PX = 32;
const FRAME_MS = 16;
const QUIET_FRAMES = Math.ceil(QUIET_SETTLE_MS / FRAME_MS);

type View = Awaited<ReturnType<typeof openConversation>>;

/** Layout gives the card's height back and clamps the offset it stood on. */
const shrink = async (view: View, px: number) => {
  view.box.contentHeight -= px;
  view.box.layout();
  await view.resize();
  await view.frame();
};

/** A tall card at the end of the transcript says it leaves, closes, and is gone. */
const closeCard = async (view: View) => {
  const release = await view.holdEnd();
  await shrink(view, CARD_PX);
  release();
  await view.frame();
};

const roomOf = (view: View) => view.box.content?.style.paddingBottom ?? "";

const roomPxOf = (view: View) => Number.parseFloat(roomOf(view)) || 0;

/** The transcript's live end says nothing there is live any more, or that it is again. */
const quietEnd = (view: View, quiet = true) => {
  const content = view.box.content;
  if (content === null) throw new Error("The conversation has no content box");
  const end = content.querySelector(`[${QUIET_END}]`);
  if (!quiet) {
    end?.remove();
    return;
  }
  if (end !== null) return;
  const marker = document.createElement("div");
  marker.setAttribute(QUIET_END, "");
  markQuietEnd(marker);
  content.append(marker);
};

const playFrames = async (view: View, count: number) => {
  for (let played = 0; played < count; played += 1) await view.frame();
};

/** The end turns quiet and stays quiet long enough to count as settled. */
const settleQuiet = async (view: View) => {
  quietEnd(view);
  await view.resize();
  await playFrames(view, QUIET_FRAMES + 1);
};

/** An anchored turn's reserve reaching `endPx` into the transcript, outside the content's flow. */
const reserveTo = (view: View, endPx: number) => {
  view.box.reserveEnd = endPx;
  const reserve = document.createElement("div");
  reserve.dataset["anchorReserve"] = "";
  reserve.getBoundingClientRect = () => new DOMRect(0, -view.box.scrollTop, 0, endPx);
  markAnchorReserve(reserve);
  view.box.content?.append(reserve);
};

/** Plays frames until the room stops changing, returning the room each frame left. */
const drainFrames = async (view: View) => {
  const rooms = [roomPxOf(view)];
  for (let count = 0; count < 120 && rooms.at(-1) !== 0; count += 1) {
    await view.frame();
    rooms.push(roomPxOf(view));
  }

  return rooms;
};

const reducedMotion = (query: string) => ({
  matches: query === "(prefers-reduced-motion: reduce)",
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
});

describe("useStickToBottom when content leaves a live end the view follows", () => {
  test("keeps the text in view where it was, standing on room while the end stays live", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    await closeCard(view);

    await view.settle();
    expect(view.box.scrollTop).toBe(top);
    expect(roomOf(view)).toBe(`${CARD_PX}px`);
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("keeps no room once an anchored reserve reaches the end the view stands on", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;
    reserveTo(view, 2_000);

    await closeCard(view);
    await view.settle();

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top);
    expect(view.box.gap).toBe(0);
  });

  test("gives up the room when a reserve that reaches the end arrives after it formed", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);
    const top = view.box.scrollTop;

    reserveTo(view, 2_000);
    await view.resize();

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top);
  });

  test("keeps the whole room when a reserve stops short of the end", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;
    reserveTo(view, 1_800);

    await closeCard(view);
    await view.settle();

    expect(roomOf(view)).toBe(`${CARD_PX}px`);
    expect(view.box.scrollTop).toBe(top);
    expect(view.box.gap).toBe(0);
  });

  test("counts content that arrives while the box leaves against the room", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    const release = await view.holdEnd();
    await shrink(view, CARD_PX);
    view.box.contentHeight += 100;
    release();
    await view.settle();

    expect(roomOf(view)).toBe(`${CARD_PX - 100}px`);
    expect(view.box.scrollTop).toBe(top);
    expect(view.box.gap).toBe(0);
  });

  test("lets content that grows afterwards fill the room without moving the view", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;
    await closeCard(view);

    view.box.contentHeight += 20;
    await view.resize();
    await view.settle();

    expect(view.box.scrollTop).toBe(top);
    expect(roomOf(view)).toBe(`${CARD_PX - 20}px`);
    expect(view.box.gap).toBe(0);
  });

  test("follows growth past the room once the room is used up", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;
    await closeCard(view);

    view.box.contentHeight += CARD_PX + 20;
    await view.resize();
    await view.settle();

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top + 20);
    expect(view.box.gap).toBe(0);
  });

  test("never piles up room when cards come and go one after another", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);

    for (const _ of [1, 2, 3]) {
      view.box.contentHeight += CARD_PX;
      await view.resize();
      await view.settle();
      await closeCard(view);
    }

    expect(roomOf(view)).toBe(`${CARD_PX}px`);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("gives the room back as the reader scrolls up, never moving what they read", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);

    const readingTop = view.box.scrollTop - 200;
    view.wheelTo(readingTop);
    await view.frame();
    expect(view.box.scrollTop).toBe(readingTop);
    expect(roomOf(view)).toBe(`${CARD_PX - 200}px`);
    expect(view.box.gap).toBe(0);

    view.wheelTo(readingTop - 400);
    await view.frame();
    expect(view.box.scrollTop).toBe(readingTop - 400);
    expect(roomOf(view)).toBe("");
  });

  test("keeps the text still in the frame the dock shrinks over the room, growing the room instead", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);
    const top = view.box.scrollTop;

    view.box.viewport += 60;
    view.box.layout();
    await view.resize();

    expect(view.box.scrollTop).toBe(top);
    await view.settle();
    expect(view.box.scrollTop).toBe(top);
    expect(roomOf(view)).toBe(`${CARD_PX + 60}px`);
    expect(view.box.gap).toBe(0);
  });

  test("lets content shrink as before once nothing at the end is leaving", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    await shrink(view, 100);

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top - 100);
  });

  test("does not hold a view the reader scrolled away from", async () => {
    const view = await openConversation(2_000);
    view.wheelTo(view.box.scrollTop - 100);
    await view.frame();

    await closeCard(view);

    expect(roomOf(view)).toBe("");
  });
});

describe("useStickToBottom when the end it follows is quiet", () => {
  test("lets the end follow a box that leaves it down frame by frame, keeping no room", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;
    await settleQuiet(view);

    const release = await view.holdEnd();
    for (const step of [1, 2, 3]) {
      await shrink(view, 40);
      expect(view.box.scrollTop).toBe(top - 40 * step);
      expect(view.box.gap).toBe(0);
      expect(view.box.content?.style.minHeight).toBe("");
    }
    release();
    await view.settle();

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top - 120);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("drains the room a live end left once the end turns quiet, a bounded step per frame", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);
    const top = view.box.scrollTop;

    quietEnd(view);
    await view.resize();
    const rooms = await drainFrames(view);

    const steps = rooms.slice(1).map((room, index) => (rooms[index] ?? 0) - room);
    expect(rooms.at(-1)).toBe(0);
    expect(steps.every((step) => step >= 0 && step <= MAX_DRAIN_STEP_PX)).toBe(true);
    expect(steps.filter((step) => step > 0).length).toBeGreaterThan(CARD_PX / MAX_DRAIN_STEP_PX);
    await view.settle();
    expect(view.box.scrollTop).toBe(top - CARD_PX);
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("drains the room a live box leaves when the end has turned quiet by the time it is gone", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    const release = await view.holdEnd();
    await shrink(view, CARD_PX);
    quietEnd(view);
    release();
    await view.frame();
    await drainFrames(view);
    await view.settle();

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top - CARD_PX);
    expect(view.box.gap).toBe(0);
  });

  test("stops draining when the reader scrolls up, leaving what they read in place", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);
    await settleQuiet(view);
    await view.frame();

    const readingTop = view.box.scrollTop - 100;
    view.wheelTo(readingTop);
    await view.frame();
    const roomAfterWheel = roomOf(view);
    await playFrames(view, QUIET_FRAMES + 2);

    expect(view.box.scrollTop).toBe(readingTop);
    expect(roomOf(view)).toBe(roomAfterWheel);
    expect(view.box.gap).toBe(0);
  });

  test("stops draining as soon as the end turns live again", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);
    await settleQuiet(view);
    await view.frame();

    quietEnd(view, false);
    const roomBefore = roomOf(view);
    const top = view.box.scrollTop;
    await view.settle();

    expect(roomPxOf(view)).toBeGreaterThan(0);
    expect(roomOf(view)).toBe(roomBefore);
    expect(view.box.scrollTop).toBe(top);
  });

  test("keeps the room while the end is live again and a box leaves it", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);
    await settleQuiet(view);
    await view.frame();

    quietEnd(view, false);
    const roomBefore = roomPxOf(view);
    const top = view.box.scrollTop;
    const release = await view.holdEnd();
    await shrink(view, 50);
    release();
    await view.settle();

    expect(roomPxOf(view)).toBe(roomBefore + 50);
    expect(view.box.scrollTop).toBe(top);
  });
});

describe("useStickToBottom when the end it follows has only just turned quiet", () => {
  test("keeps the room until the end has stayed quiet for the settle time", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);
    const top = view.box.scrollTop;

    quietEnd(view);
    await view.resize();
    await playFrames(view, QUIET_FRAMES - 2);

    expect(roomPxOf(view)).toBe(CARD_PX);
    expect(view.box.scrollTop).toBe(top);
    await drainFrames(view);
    expect(roomOf(view)).toBe("");
  });

  test("starts the wait again when the end turns live and quiet in between", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);
    const top = view.box.scrollTop;

    quietEnd(view);
    await view.resize();
    await playFrames(view, QUIET_FRAMES - 4);
    quietEnd(view, false);
    await view.frame();
    quietEnd(view);
    await view.resize();
    await playFrames(view, QUIET_FRAMES - 4);

    expect(roomPxOf(view)).toBe(CARD_PX);
    expect(view.box.scrollTop).toBe(top);
  });

  test("holds a box leaving an end that just turned quiet as room, so a Lead that wakes reuses it", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;
    quietEnd(view);
    await view.resize();

    const release = await view.holdEnd();
    await shrink(view, 40);
    release();
    await view.frame();

    expect(view.box.scrollTop).toBe(top);
    expect(roomPxOf(view)).toBe(40);
    quietEnd(view, false);
    view.box.contentHeight += 40;
    view.box.layout();
    await view.resize();
    await view.settle();
    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top);
  });
});

describe("useStickToBottom when the end it follows is quiet under reduced motion", () => {
  let mediaSpy: Mock<typeof window.matchMedia> | null = null;

  afterEach(() => {
    mediaSpy?.mockRestore();
    mediaSpy = null;
  });

  const openReduced = () => {
    mediaSpy = spyOn(window, "matchMedia").mockImplementation(reducedMotion);
    return openConversation(2_000);
  };

  test("lands the room a live end left in one commit once the end turns quiet", async () => {
    const view = await openReduced();
    await closeCard(view);
    await view.settle();
    const top = view.box.scrollTop;

    quietEnd(view);
    await view.resize();

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top - CARD_PX);
    expect(view.box.gap).toBe(0);
  });

  test("lands a box's removal from a quiet end and the room left before in one commit", async () => {
    const view = await openReduced();
    await closeCard(view);
    await view.settle();
    const top = view.box.scrollTop;
    quietEnd(view);

    const release = await view.holdEnd();
    expect(view.box.scrollTop).toBe(top);
    view.box.contentHeight -= 50;
    release();

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top - CARD_PX - 50);
    await view.settle();
    expect(view.box.scrollTop).toBe(top - CARD_PX - 50);
    expect(view.box.gap).toBe(0);
  });
});
