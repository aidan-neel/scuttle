import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, createThread, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asRecord, records } from "./json.ts";
import {
  COMPOSER,
  CREW_ROW_REM,
  js,
  mcpDirective,
  remToPx,
  type Scenario,
  type ScenarioContext,
  within,
} from "./scenarioKit.ts";
import { delegateFromCaptain, settleCrew } from "./scenariosCrew.ts";

const SENTENCE =
  "The bench reran every flaky suite on its own worktree and kept a log of each retry so the next run can skip what already passed. ";

const SAMPLE_TAIL = `(() => {
  const scroller = document.querySelector("[data-transcript-scroller]");
  const state = { frames: 0, doubled: 0, moves: 0, landed: [], blinks: [], overlaps: [], steps: [], gaps: [], running: true };
  let count = document.querySelectorAll("article[data-turn-id]").length;
  const prompt = [...document.querySelectorAll("[data-user-bubble]")].at(-1);
  state.idleWidth = prompt?.offsetWidth;
  let lastY = null;
  const seen = new Map();
  let ys = [];
  let last = null;
  const contentY = (rect) => rect.top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  const clipBottom = (node) => {
    let clip = Infinity;
    for (let el = node.parentElement; el && el !== scroller; el = el.parentElement) {
      if (getComputedStyle(el).overflowY !== "visible") clip = Math.min(clip, el.getBoundingClientRect().bottom);
    }
    return clip;
  };
  const opacityOf = (node) => {
    let value = 1;
    for (let el = node; el && el !== scroller; el = el.parentElement) value *= Number(getComputedStyle(el).opacity);
    return value;
  };
  const paintedBottom = (article) => {
    const rects = [];
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (text.textContent.trim().length === 0 || text.parentElement.closest("[data-crew-row]")) continue;
      range.selectNodeContents(text);
      for (const rect of range.getClientRects()) if (rect.height > 0) rects.push([rect.bottom, text.parentElement]);
    }
    for (const el of article.querySelectorAll("[data-user-bubble], button, img, svg")) {
      if (el.closest("[data-crew-row]")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height > 0) rects.push([rect.bottom, el]);
    }
    let bottom = -Infinity;
    for (const [value, el] of rects) {
      if (opacityOf(el) < 0.02) continue;
      bottom = Math.max(bottom, Math.min(value, clipBottom(el)));
    }
    return bottom;
  };
  const tick = () => {
    if (!state.running) return;
    const rows = document.querySelectorAll('[data-crew-row="live"]');
    if (rows.length > 1) state.doubled += 1;
    const tail = rows[rows.length - 1];
    if (tail && tail !== last) {
      if (last !== null) state.moves += 1;
      ys = [];
      last = tail;
    }
    const articles = document.querySelectorAll("article[data-turn-id]");
    const article = articles[articles.length - 1];
    const header = tail?.firstElementChild;
    if (header && article) {
      const record = seen.get(header) ?? { shown: false, dropped: 0 };
      const rect = header.getBoundingClientRect();
      const visible = Math.min(rect.bottom, clipBottom(header)) - rect.top;
      const opacity = visible > 0 ? opacityOf(header) : 0;
      if (opacity >= 0.99) {
        if (record.dropped > 0) state.blinks.push("crew row header:" + record.dropped);
        record.shown = true;
        record.dropped = 0;
      } else if (record.shown) {
        record.dropped += 1;
      }
      seen.set(header, record);
      if (visible > 0) {
        state.frames += 1;
        const gap = rect.top - paintedBottom(article);
        state.gaps.push(Math.round(gap));
        if (gap < -0.5) state.overlaps.push(Math.round(gap));
        const y = contentY(tail.getBoundingClientRect());
        if (articles.length > count && lastY !== null) {
          state.landed.push(Math.round(y - lastY));
          state.runningWidth = prompt?.offsetWidth;
        }
        ys.push(y);
        const d = ys.slice(-4).map((v, i, a) => (i === 0 ? 0 : v - a[i - 1])).slice(1);
        if (d.length === 3 && Math.abs(d[1]) > 8 && Math.abs(d[0]) < 1 && Math.abs(d[2]) < 1) state.steps.push(Math.round(d[1]));
      }
    }
    count = articles.length;
    lastY = tail ? contentY(tail.getBoundingClientRect()) : null;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__tailSample = { stop: () => { state.running = false; return state; } };
})()`;

const list = (value: unknown) => (Array.isArray(value) ? value.map(Number) : []);

const REPLY_AT_REST = `(() => {
  const articles = document.querySelectorAll("article[data-turn-id]");
  const box = articles[articles.length - 1]?.querySelector(".response-prose")?.closest("[data-assistant-messages] > div");
  return box ? box.style.height + "|" + box.style.overflowY : "missing";
})()`;

const CREW_ROW_HEIGHT = `document.querySelector('[data-crew-row="live"] > div')?.getBoundingClientRect().height ?? 0`;

/** Runs a turn whose reply grows above the live crew row and samples the row on every frame. */
const replyAboveTail = async (
  ctx: ScenarioContext,
  threadId: string,
  label: string,
  prompt: string,
) => {
  const { h, page, check } = ctx;
  await page.eval(SAMPLE_TAIL);
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt });
  await waitForRunning(h, threadId);
  await waitForIdle(h, threadId, 60_000);
  await Bun.sleep(1_500);
  const result = asRecord(await page.eval("window.__tailSample.stop()"), "tail");
  const gaps = list(result.gaps);
  const overlaps = list(result.overlaps);
  const steps = list(result.steps);
  const blinks = Array.isArray(result.blinks) ? result.blinks.map(String) : [];
  ctx.note(
    `TAIL ${label} ${JSON.stringify({ frames: result.frames, landed: result.landed, moves: result.moves, doubled: result.doubled, blinks, overlaps: overlaps.length, steps, minGap: Math.min(...gaps), maxGap: Math.max(...gaps) })}`,
  );
  await ctx.shot(label);
  check(
    `${label}: the crew row was sampled under the growing reply`,
    Number(result.frames) > 120,
    result.frames,
  );
  const landed = list(result.landed);
  check(
    "The previous prompt keeps its width while the next turn runs",
    Number(result.idleWidth) > 0 && result.idleWidth === result.runningWidth,
    { idle: result.idleWidth, running: result.runningWidth },
  );
  check(
    `${label}: one live crew row stays put as the new turn lands above it`,
    result.doubled === 0 &&
      result.moves === 0 &&
      landed.length > 0 &&
      landed.every((dy) => Math.abs(dy) <= 1),
    { doubled: result.doubled, moves: result.moves, landed },
  );
  check(
    `${label}: the crew row never overlaps the reply above it`,
    overlaps.length === 0,
    overlaps.slice(0, 10),
  );
  check(`${label}: the crew row never blinks out and back`, blinks.length === 0, blinks);
  check(`${label}: the crew row never steps down in one frame`, steps.length === 0, steps);
};

const tailFollowsStream: Scenario = {
  id: 74,
  name: "The live crew row rides under a growing reply without overlapping or stepping",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const lead = await createAgent(h, fx, "Tail Lead");
    await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt: "Say hello" });
    await waitForIdle(h, lead.primaryThreadId);

    await page.resize(1440, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(COMPOSER, 20_000);
    await Bun.sleep(1_000);
    await delegateFromCaptain(ctx, lead, "Watch the cache", "Watch it [slow:60]");
    await page.waitForSelector('[data-crew-row="live"]', 15_000);
    await Bun.sleep(800);
    const height = await page.eval(CREW_ROW_HEIGHT);
    const rowHeight = await remToPx(page, CREW_ROW_REM);
    check("The crew row holds a fixed one-row height", within(Number(height), rowHeight, 0.5), {
      height,
      rowHeight,
    });
    const say = mcpDirective("scuttle_send_to_user", { message: SENTENCE.repeat(3) });
    await replyAboveTail(
      ctx,
      lead.primaryThreadId,
      "lead-messages",
      `Write it up ${say}${say}[slow:3]`,
    );

    const thread = await createThread(h, fx, "Say hello");
    await waitForIdle(h, thread);
    await page.goto(ctx.url(`/threads/${thread}`));
    await page.waitForSelector(COMPOSER, 20_000);
    await Bun.sleep(1_000);
    const replyPath = NodePath.join(h.tempRoot, "tail-stream.md");
    NodeFS.writeFileSync(replyPath, SENTENCE.repeat(5));
    const write = `[stream:${replyPath}]`;
    await h.apiOk("POST", `/api/threads/${thread}/turns`, {
      prompt: `${SENTENCE.repeat(2)}${write}`,
    });
    await waitForRunning(h, thread);
    await waitForIdle(h, thread, 60_000);
    await Bun.sleep(600);
    check(
      "A streamed reply has no inline height or clip at rest",
      (await page.eval(REPLY_AT_REST)) === "|",
      await page.eval(REPLY_AT_REST),
    );
    await h.apiOk("POST", `/api/threads/${thread}/turns`, {
      prompt: mcpDirective("scuttle_delegate_task", {
        title: "Watch the logs",
        brief: "Watch them [slow:60]",
        role: "small",
      }),
    });
    await page.waitForSelector('[data-crew-row="live"]', 15_000);
    await waitForIdle(h, thread);
    await Bun.sleep(800);
    await replyAboveTail(ctx, thread, "streaming-tail", `Write it up ${write}`);
  },
};

const SAMPLE_INLINE = `(() => {
  const state = { frames: 0, tracks: {}, running: true };
  const targets = {
    header: () => document.querySelector('[data-crew-row="live"] [data-crew-header]'),
  };
  const read = (now) => {
    state.frames += 1;
    for (const [name, find] of Object.entries(targets)) {
      const node = find();
      const track = (state.tracks[name] ??= { last: null, at: null, moves: [] });
      const x = node ? Math.round(node.getBoundingClientRect().right * 10) / 10 : null;
      if (x !== null && track.last !== null && x !== track.last) track.moves.push([Math.round((x - track.last) * 10) / 10, Math.round(now - track.at)]);
      track.last = x;
      track.at = now;
    }
  };
  const channel = new MessageChannel();
  channel.port1.onmessage = () => read(performance.now());
  const tick = () => {
    if (!state.running) return;
    channel.port2.postMessage(null);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__inlineSample = { stop: () => { state.running = false; return state; } };
})()`;

const FRAME_MS = 16.7;
const MAX_STEP_PX = 40;

/**
 * Every tracked edge that moved got there at no more than 40px per 16.7ms of elapsed time, and no
 * single on-time frame carried most of the way. Each frame is read once its rAF callbacks have run,
 * timed with performance.now(), the clock motion animates on, so a frame that ran late stretches
 * the allowance with it: load alone cannot fail a smooth slide while a real snap still does.
 */
const checkInlineMotion = async (ctx: ScenarioContext, label: string) => {
  const result = asRecord(await ctx.page.eval("window.__inlineSample.stop()"), "inline");
  const tracks = asRecord(result.tracks, "tracks");
  const jumps = Object.entries(tracks).flatMap(([name, value]) => {
    const moves = asRecord(value, name).moves;
    const pairs = (Array.isArray(moves) ? moves : []).map((move) => list(move));
    const path = pairs.reduce((sum, [dx = 0]) => sum + Math.abs(dx), 0);
    return pairs.flatMap(([dx = 0, dt = FRAME_MS]) => {
      const perFrame = (Math.abs(dx) * FRAME_MS) / Math.max(dt, FRAME_MS);
      const snap = path > 8 && dt <= FRAME_MS * 1.5 && Math.abs(dx) > path * 0.6;
      return perFrame > MAX_STEP_PX || snap ? [`${name}: ${dx}px in ${dt}ms of ${path}px`] : [];
    });
  });
  ctx.note(`INLINE ${label} ${JSON.stringify(result)}`);
  ctx.check(
    `${label}: the crew row's header edge slides at most ${MAX_STEP_PX}px per ${FRAME_MS}ms, never most of the way in one frame`,
    jumps.length === 0,
    jumps,
  );
  return result;
};

const ROW = '[data-crew-row="live"]';
const ASK = "[data-bot-tail] [data-crew-ask]";

const workerLink = (threadId: string) => `${ROW} [data-crew-worker=${js(threadId)}] a`;

const FACE_PAINT = `[...document.querySelectorAll('[data-crew-row] [data-crew-worker] :is(.bot-identicon, span[aria-hidden]:has(> svg))')].map((face) => ({
  filter: getComputedStyle(face).filter,
  border: getComputedStyle(face).borderTopWidth,
}))`;

const CLIPPED_TEXT = `[...document.querySelectorAll('${ROW} [data-crew-worker] *')]
  .filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()))
  .map((el) => {
    const style = getComputedStyle(el);
    const truncates = style.textOverflow === "ellipsis" && style.overflowX !== "visible";
    const range = document.createRange();
    range.selectNodeContents(el);
    const right = truncates ? el.getBoundingClientRect().right : range.getBoundingClientRect().right;
    let clip = Infinity;
    for (let up = el.parentElement; up && !up.matches("[data-crew-row]"); up = up.parentElement) {
      if (getComputedStyle(up).overflowX !== "visible") clip = Math.min(clip, up.getBoundingClientRect().right);
    }
    return { text: el.textContent.trim(), cut: right > clip + 0.5, ellipsis: truncates && el.scrollWidth > el.clientWidth };
  })`;

const TITLE_WIDTHS = `[...document.querySelectorAll('${ROW} [data-crew-worker] a .truncate')].map((label) => ({
  title: label.textContent,
  width: Math.round(label.getBoundingClientRect().width),
  full: label.scrollWidth <= label.clientWidth,
}))`;

const NARROW_ROW_PX = 260;

const narrowRow = (width: string) =>
  `(() => { document.querySelector(${js(ROW)}).style.width = ${js(width)}; return true; })()`;

const checkNarrowTitles = async (ctx: ScenarioContext) => {
  const wide = records(await ctx.page.eval(TITLE_WIDTHS), "titles");
  ctx.check(
    "At full width every worker's title in the roster shows in full",
    wide.length > 0 && wide.every((title) => title.full === true && Number(title.width) > 10),
    wide,
  );
  await ctx.page.eval(narrowRow(`${NARROW_ROW_PX}px`));
  await Bun.sleep(400);
  const texts = records(await ctx.page.eval(CLIPPED_TEXT), "texts");
  await ctx.shot("narrow-titles");
  ctx.check(
    `In a ${NARROW_ROW_PX}px crew row the title truncates with an ellipsis and no text is cut mid-glyph`,
    texts.length > 0 && texts.every((text) => text.cut === false) && texts.some((t) => t.ellipsis),
    texts,
  );
  await ctx.page.eval(narrowRow(""));
  await Bun.sleep(400);
};

const focusSurvivesSummary: Scenario = {
  id: 75,
  name: "A focused worker link in the open crew row keeps focus when the crew changes",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const lead = await createAgent(h, fx, "Focus Lead");
    const asker = await delegateFromCaptain(ctx, lead, "Drop the fixture", "Look at the fixture");
    await settleCrew(ctx, asker);
    await waitForIdle(h, lead.primaryThreadId, 60_000);
    const watcher = await delegateFromCaptain(
      ctx,
      lead,
      "Watch the cache hit rate across every bench run",
      "Watch it [slow:120]",
    );

    await page.resize(1440, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(ROW, 20_000);
    await page.click(`${ROW} [data-crew-header] button[aria-expanded]`);
    await page.waitForSelector(workerLink(watcher.childThreadId), 20_000);
    await Bun.sleep(400);
    const faces = records(await page.eval(FACE_PAINT), "faces");
    check(
      "Crew faces are borderless, with no CSS filter to repaint",
      faces.length > 0 && faces.every((face) => face.filter === "none" && face.border === "0px"),
      faces,
    );

    await page.eval(SAMPLE_INLINE);
    await ctx.h.apiOk("PATCH", `/api/threads/${asker.childThreadId}`, {
      runtimeMode: "approval-required",
    });
    await ctx.h.apiOk("POST", `/api/delegations/${asker.delegationId}/messages`, {
      message: "Run the tests before the push [permission]",
    });
    await page.waitForSelector(workerLink(asker.childThreadId), 20_000);
    await page.waitForSelector(ASK, 20_000);
    await Bun.sleep(600);
    await ctx.shot("needs-you");
    await checkInlineMotion(ctx, "needs-you in");
    const header = String(await page.text(`${ROW} > [data-crew-header]`));
    check(
      "The open crew row counts the active worker and offers the asking worker's answers on its line",
      header.startsWith("1 worker on it") &&
        (await page.exists(workerLink(watcher.childThreadId))) &&
        (await page.exists(
          `${ROW} [data-crew-worker=${js(asker.childThreadId)}] button[aria-label^="Allow "]`,
        )),
      header,
    );
    await checkNarrowTitles(ctx);

    await page.eval(`document.querySelector(${js(workerLink(asker.childThreadId))}).focus()`);
    const focusedLink = `document.activeElement === document.querySelector(${js(workerLink(asker.childThreadId))})`;
    check("The asking worker's link takes focus", (await page.eval(focusedLink)) === true);
    await page.eval(SAMPLE_INLINE);
    const logs = await delegateFromCaptain(ctx, lead, "Watch the logs", "Watch them [slow:120]");
    await page.waitForSelector(workerLink(logs.childThreadId), 20_000);
    await Bun.sleep(600);
    await ctx.shot("summary-changed");
    check(
      "Focus stays on the same worker's link after a worker joins",
      (await page.eval(focusedLink)) === true,
      await page.eval("document.activeElement?.outerHTML.slice(0, 160) ?? null"),
    );
    await checkInlineMotion(ctx, "worker joins");

    await page.eval(SAMPLE_INLINE);
    await page.eval(
      `[...document.querySelectorAll(${js(`${ASK} button`)})].find((b) => b.textContent.trim() === "Allow once").click()`,
    );
    await page.waitForGone(ASK, 20_000);
    await Bun.sleep(800);
    await checkInlineMotion(ctx, "needs-you out");
  },
};

export const TAIL_STREAM_SCENARIOS: ReadonlyArray<Scenario> = [
  tailFollowsStream,
  focusSurvivesSummary,
];
