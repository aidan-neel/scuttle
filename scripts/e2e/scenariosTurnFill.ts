import { createThread, getThreadDetail, threadOf, turnsOf, waitForIdle } from "./fixtures.ts";
import { getNumber, getString, records } from "./json.ts";
import {
  js,
  openThreadsAsTabs,
  type Scenario,
  type ScenarioContext,
  succeeds,
  TAB,
} from "./scenarioKit.ts";
import { SCROLLER, scrollState, tallPrompt } from "./scenariosAutoScroll.ts";

const FIRST_WINDOW_TURNS = 24;
const FILL_WATCH_MS = 2_000;
// Less than the distance at which scrolling down pins the view to the bottom again.
const READER_SCROLL_UP_PX = 150;

// The desktop app runs in WebKit, which has no scroll anchoring to hide a missing correction.
const WITHOUT_SCROLL_ANCHORING = `(() => {
  const style = document.createElement("style");
  style.textContent = "* { overflow-anchor: none !important; }";
  document.head.append(style);
})()`;

const turnArticle = (turnId: string) => `article[data-turn-id="${turnId}"]`;

interface SeededTurns {
  readonly id: string;
  readonly turnIds: ReadonlyArray<string>;
}

const seedTurns = async (
  ctx: ScenarioContext,
  count: number,
  prompt: (index: number) => string,
): Promise<SeededTurns> => {
  const { h, fx } = ctx;
  const id = await createThread(h, fx, prompt(0));
  await waitForIdle(h, id);
  for (let index = 1; index < count; index += 1) {
    await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: prompt(index) });
    await waitForIdle(h, id);
  }
  const turns = turnsOf(await getThreadDetail(h, id));
  return { id, turnIds: turns.map((turn) => getString(turn, "id", "turn")) };
};

/**
 * Samples after each paint. The first paint is the one that must already be full, and a sample
 * taken in the frame callback would still see the layout from before it.
 */
const watchFill = (lastTurnId: string, scrollUpPx: number) => `(() => {
  const frames = [];
  window.__e2eFill = frames;
  const until = performance.now() + ${FILL_WATCH_MS};
  const painted = new MessageChannel();
  painted.port1.onmessage = () => {
    const last = document.querySelector(${js(turnArticle(lastTurnId))});
    const scroller = last?.closest(".overflow-y-auto");
    if (!scroller) return;
    if (frames.length === 0 && ${scrollUpPx} > 0) {
      // A wheel scroll reaches the page as a scroll event before the frame's other callbacks.
      scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -${scrollUpPx} }));
      scroller.scrollTop -= ${scrollUpPx};
      scroller.dispatchEvent(new Event("scroll"));
    }
    const turns = scroller.querySelectorAll("article[data-turn-id]");
    const scrollerTop = scroller.getBoundingClientRect().top;
    frames.push({
      count: turns.length,
      gap: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight,
      lastTop: last.getBoundingClientRect().top,
      firstTop: turns[0].getBoundingClientRect().top - scrollerTop,
    });
  };
  const tick = () => {
    painted.port2.postMessage(0);
    if (performance.now() < until) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

const switchAndWatchFill = async (ctx: ScenarioContext, thread: SeededTurns, scrollUpPx = 0) => {
  const { h, page } = ctx;
  const lastTurnId = thread.turnIds.at(-1) ?? "";
  const title = getString(threadOf(await getThreadDetail(h, thread.id)), "title", "thread");
  const tab = await page.pick(TAB, { text: title });
  if (tab === null) throw new Error(`No tab for "${title}"`);
  await page.eval(watchFill(lastTurnId, scrollUpPx));
  const lastTurn = await page.sampleRect(turnArticle(lastTurnId), FILL_WATCH_MS, () =>
    page.click(tab),
  );
  const frames = records(await page.eval("window.__e2eFill"), "fill frames").map((frame) => ({
    count: getNumber(frame, "count", "frame"),
    gap: getNumber(frame, "gap", "frame"),
    lastTop: getNumber(frame, "lastTop", "frame"),
    firstTop: getNumber(frame, "firstTop", "frame"),
  }));
  const first = frames[0];
  const final = frames.at(-1);
  if (first === undefined || final === undefined) {
    throw new Error(`"${title}" never showed its last turn`);
  }
  const tops = frames.map((frame) => frame.lastTop);
  return {
    lastTurn,
    first,
    final,
    filledAtFrame: frames.findIndex((frame) => frame.count === final.count),
    maxGap: Math.max(...frames.map((frame) => frame.gap)),
    lastTopSpread: Math.max(...tops) - Math.min(...tops),
  };
};

const checkPinnedFill = async (ctx: ScenarioContext, label: string, thread: SeededTurns) => {
  const { check } = ctx;
  const mounted = Math.min(thread.turnIds.length, FIRST_WINDOW_TURNS);
  const fill = await switchAndWatchFill(ctx, thread);
  check(
    `${label}: the first frame fills the viewport with fewer turns than the first window`,
    fill.first.count < mounted && fill.first.firstTop <= 0,
    fill,
  );
  check(`${label}: the first window is mounted within 2 s`, fill.final.count === mounted, fill);
  check(
    `${label}: the last turn never moves while earlier turns are mounted`,
    fill.lastTurn.samples > 10 &&
      fill.lastTurn.maxY - fill.lastTurn.minY <= 1 &&
      fill.lastTopSpread <= 1,
    fill,
  );
  check(`${label}: every frame is at the bottom`, fill.maxGap < 4, fill);
};

const progressiveTurnFill: Scenario = {
  id: 54,
  name: "A switched conversation mounts its newest turns first and keeps the reader's place",
  run: async (ctx) => {
    const { page, check } = ctx;
    const tall = await seedTurns(ctx, FIRST_WINDOW_TURNS + 2, (index) =>
      index === 0 ? "Fill tall turns" : tallPrompt(`tall ${index}`, 30),
    );
    const short = await seedTurns(ctx, 14, (index) => `Fill short turns ${index}`);
    const light = await seedTurns(ctx, 1, () => "Fill from here");
    await openThreadsAsTabs(ctx, [tall.id, short.id, light.id]);
    await page.eval(WITHOUT_SCROLL_ANCHORING);

    await checkPinnedFill(ctx, "Tall turns", tall);
    await ctx.shot("tall-filled");

    check(
      "The earlier turns are offered once the first window is mounted",
      (await page.eval(`document.body.innerText.includes("Show earlier messages (2 more)")`)) ===
        true,
    );
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.textContent.startsWith("Show earlier messages")).focus()`,
    );
    await page.eval(
      `${SCROLLER}.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })); ${SCROLLER}.scrollTop = 300`,
    );
    const loaded = await succeeds(
      page.waitFor(
        `document.querySelectorAll("article[data-turn-id]").length === ${tall.turnIds.length}`,
        2_000,
      ),
    );
    check("Scrolling to the top loads the earlier turns", loaded);
    check(
      "Focus on Show earlier messages moves to the first turn when the button goes away",
      (await page.eval(
        `document.activeElement === document.querySelector("article[data-turn-id]")`,
      )) === true,
      await page.eval(`document.activeElement?.tagName`),
    );

    // WebKit has no requestIdleCallback either, so the rest runs the fill on its timer.
    await page.eval("window.requestIdleCallback = undefined");
    await checkPinnedFill(ctx, "Short turns", short);
    check(
      "The short turns overflow the viewport",
      Number((await scrollState(ctx)).overflow) > 200,
      await scrollState(ctx),
    );

    const reading = await switchAndWatchFill(ctx, tall, READER_SCROLL_UP_PX);
    check(
      "A reader who scrolls up during the fill keeps their place",
      reading.lastTopSpread <= 1 && Math.abs(reading.final.gap - READER_SCROLL_UP_PX) <= 1,
      reading,
    );
    check(
      "The fill stops for that reader and offers the rest as earlier messages",
      reading.final.count === reading.first.count &&
        (await page.eval(
          `document.body.innerText.includes("Show earlier messages (${tall.turnIds.length - reading.final.count} more)")`,
        )) === true,
      reading,
    );
  },
};

export const TURN_FILL_SCENARIOS: ReadonlyArray<Scenario> = [progressiveTurnFill];
