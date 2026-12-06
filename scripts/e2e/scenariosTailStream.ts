import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asRecord, records } from "./json.ts";
import { COMPOSER, js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";
import { delegateFromCaptain, settleCrew } from "./scenariosCrew.ts";

const SENTENCE =
  "The bench reran every flaky suite on its own worktree and kept a log of each retry so the next run can skip what already passed. ";

const SAMPLE_TAIL = `(() => {
  const scroller = document.querySelector('[class*="@container/transcript"]');
  const MARKERS = ["[data-bot-lead]", "[data-crew-workers]", "[data-crew-ask]"];
  const state = { frames: 0, landed: [], blinks: [], overlaps: [], steps: [], gaps: [], running: true };
  const seen = new Map();
  const ys = [];
  let count = document.querySelectorAll("article[data-turn-id]").length;
  let lastY = null;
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
      if (text.textContent.trim().length === 0) continue;
      range.selectNodeContents(text);
      for (const rect of range.getClientRects()) if (rect.height > 0) rects.push([rect.bottom, text.parentElement]);
    }
    for (const el of article.querySelectorAll("[data-user-bubble], button, img, svg")) {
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
    const tail = document.querySelector("[data-bot-tail]");
    const articles = document.querySelectorAll("article[data-turn-id]");
    const article = articles[articles.length - 1];
    if (tail && article) {
      let top = Infinity;
      for (const selector of MARKERS) {
        const node = [...tail.querySelectorAll(selector)].find((el) => !el.closest("[data-leaving]"));
        const record = seen.get(selector) ?? { shown: false, dropped: 0 };
        const rect = node?.getBoundingClientRect();
        const visible = rect ? Math.min(rect.bottom, clipBottom(node)) - rect.top : 0;
        const opacity = node && visible > 0 ? opacityOf(node) : 0;
        if (opacity >= 0.99) {
          if (record.dropped > 0) state.blinks.push(selector + ":" + record.dropped);
          record.shown = true;
          record.dropped = 0;
        } else if (record.shown) {
          record.dropped += 1;
        }
        seen.set(selector, record);
        if (node && visible > 0) top = Math.min(top, rect.top);
      }
      if (top < Infinity) {
        state.frames += 1;
        const gap = top - paintedBottom(article);
        state.gaps.push(Math.round(gap));
        if (gap < -0.5) state.overlaps.push(Math.round(gap));
        const y = contentY(tail.getBoundingClientRect());
        if (articles.length > count && lastY !== null) state.landed.push(Math.round(y - lastY));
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
  const box = articles[articles.length - 1]?.querySelector(".response-prose")?.parentElement;
  return box ? box.style.height + "|" + box.style.overflowY : "missing";
})()`;

const TAIL_RHYTHM = `(() => {
  const top = (selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? null;
  const handoff = [...document.querySelectorAll("[data-crew-handoff] > button")].at(-1);
  const lead = top("[data-bot-tail] [data-bot-lead]");
  const workers = top("[data-bot-tail] [data-crew-workers]");
  if (!handoff || lead === null || workers === null) return null;
  return [Math.round(lead - handoff.getBoundingClientRect().top), Math.round(workers - lead)];
})()`;

const streamUnderTail = async (ctx: ScenarioContext, threadId: string, label: string) => {
  const { h, page, check } = ctx;
  const replyPath = NodePath.join(h.tempRoot, `tail-stream-${label}.md`);
  NodeFS.writeFileSync(replyPath, SENTENCE.repeat(5));
  await page.eval(SAMPLE_TAIL);
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, {
    prompt: `Write it up [stream:${replyPath}]`,
  });
  await waitForRunning(h, threadId);
  await waitForIdle(h, threadId, 60_000);
  await Bun.sleep(1_500);
  const result = asRecord(await page.eval("window.__tailSample.stop()"), "tail");
  const gaps = list(result.gaps);
  const overlaps = list(result.overlaps);
  const steps = list(result.steps);
  const blinks = Array.isArray(result.blinks) ? result.blinks.map(String) : [];
  ctx.note(
    `TAIL ${label} ${JSON.stringify({ frames: result.frames, landed: result.landed, blinks, overlaps: overlaps.length, steps, minGap: Math.min(...gaps), maxGap: Math.max(...gaps) })}`,
  );
  await ctx.shot(label);
  check(
    `${label}: the tail was sampled under the streaming reply`,
    Number(result.frames) > 120,
    result.frames,
  );
  if (label === "showing-tail") {
    const landed = list(result.landed);
    check(
      `${label}: the tail holds still on the frame the new turn lands`,
      landed.length > 0 && landed.every((dy) => Math.abs(dy) <= 1),
      landed,
    );
  }
  check(
    `${label}: the tail never overlaps the turn above it`,
    overlaps.length === 0,
    overlaps.slice(0, 10),
  );
  check(`${label}: no tail row blinks out and back`, blinks.length === 0, blinks);
  check(`${label}: the tail never steps down in one frame`, steps.length === 0, steps);
};

const tailFollowsStream: Scenario = {
  id: 74,
  name: "The live tail rides under a streaming reply without overlapping or stepping",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const lead = await createAgent(h, fx, "Tail Lead");
    await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt: "Say hello" });
    await waitForIdle(h, lead.primaryThreadId);

    await page.resize(1440, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(COMPOSER, 20_000);
    await Bun.sleep(1_000);
    await streamUnderTail(ctx, lead.primaryThreadId, "fresh-tail");
    await waitForIdle(h, lead.primaryThreadId, 60_000);
    await Bun.sleep(600);
    check(
      "A streamed reply has no inline height or clip at rest",
      (await page.eval(REPLY_AT_REST)) === "|",
      await page.eval(REPLY_AT_REST),
    );

    await delegateFromCaptain(ctx, lead, "Watch the cache", "Watch it [slow:60]");
    await page.waitForSelector("[data-bot-tail] [data-crew-workers]", 15_000);
    await Bun.sleep(800);
    const rhythm = list(await page.eval(TAIL_RHYTHM));
    check(
      "The handoff line, the Lead line and the workers line share one row rhythm",
      rhythm.length === 2 && rhythm[0] === rhythm[1],
      rhythm,
    );
    await streamUnderTail(ctx, lead.primaryThreadId, "showing-tail");
  },
};

const SAMPLE_INLINE = `(() => {
  const state = { frames: 0, leaving: 0, tracks: {}, running: true };
  const targets = {
    timer: () => document.querySelector("[data-bot-tail] [data-crew-workers] [data-crew-clock]"),
  };
  const read = (now) => {
    state.frames += 1;
    if (document.querySelector("[data-bot-tail] :is([data-crew-workers], [role=group]) [data-leaving]")) state.leaving += 1;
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

const INLINE_SWAP_FITS = `[...document.querySelectorAll("[data-bot-tail] .inline-grid")].every((box) => {
  const shown = box.querySelector(":scope > :not([data-leaving])");
  return shown !== null && Math.abs(box.getBoundingClientRect().width - shown.getBoundingClientRect().width) <= 1;
})`;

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
    `${label}: tail text slides at most ${MAX_STEP_PX}px per ${FRAME_MS}ms, never most of the way in one frame`,
    jumps.length === 0,
    jumps,
  );
  return result;
};

const workerLink = (threadId: string) => `[data-bot-tail] [data-waiting-worker=${js(threadId)}] a`;

const RINGED_FACES = `[...document.querySelectorAll("[data-bot-tail] [data-crew-workers] .bot-identicon")].map((face) => ({
  filter: getComputedStyle(face).filter,
  stroke: getComputedStyle(face.querySelector(".bi-body")).stroke,
}))`;

const CLIPPED_TEXT = `[...document.querySelectorAll("[data-bot-tail] :is([data-crew-workers], [data-bot-lead]) *")]
  .filter((el) => !el.closest("[data-leaving]") && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()))
  .map((el) => {
    const style = getComputedStyle(el);
    const truncates = style.textOverflow === "ellipsis" && style.overflowX !== "visible";
    const range = document.createRange();
    range.selectNodeContents(el);
    const right = truncates ? el.getBoundingClientRect().right : range.getBoundingClientRect().right;
    let clip = Infinity;
    for (let up = el.parentElement; up && !up.matches("[data-bot-tail]"); up = up.parentElement) {
      if (getComputedStyle(up).overflowX !== "visible") clip = Math.min(clip, up.getBoundingClientRect().right);
    }
    return { text: el.textContent.trim(), cut: right > clip + 0.5, ellipsis: truncates && el.scrollWidth > el.clientWidth };
  })`;

const KEY_WIDTHS = `[...document.querySelectorAll("[data-bot-tail] [data-waiting-worker] .truncate")].map((label) => ({
  key: label.textContent,
  width: Math.round(label.getBoundingClientRect().width),
  full: label.scrollWidth <= label.clientWidth,
}))`;

const NARROW_TAIL_PX = 260;

const narrowTail = (width: string) =>
  `(() => { document.querySelector("[data-bot-tail]").style.width = ${js(width)}; return true; })()`;

const checkNarrowKeys = async (ctx: ScenarioContext) => {
  const wide = records(await ctx.page.eval(KEY_WIDTHS), "keys");
  ctx.check(
    "At full width every worker key in the tail shows in full",
    wide.length > 0 && wide.every((key) => key.full === true && Number(key.width) > 10),
    wide,
  );
  await ctx.page.eval(narrowTail(`${NARROW_TAIL_PX}px`));
  await Bun.sleep(400);
  const texts = records(await ctx.page.eval(CLIPPED_TEXT), "texts");
  const narrow = records(await ctx.page.eval(KEY_WIDTHS), "keys");
  await ctx.shot("narrow-keys");
  ctx.check(
    `In a ${NARROW_TAIL_PX}px tail worker keys truncate with an ellipsis and no text is cut mid-glyph`,
    texts.length > 0 &&
      texts.every((text) => text.cut === false) &&
      texts.some((text) => text.ellipsis) &&
      narrow.every((key) => Number(key.width) >= 10),
    { texts, narrow },
  );
  await ctx.page.eval(narrowTail(""));
  await Bun.sleep(400);
};

const focusSurvivesSummary: Scenario = {
  id: 75,
  name: "A focused worker link in the live tail keeps focus when the waiting line changes",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const lead = await createAgent(h, fx, "Focus Lead");
    const asker = await delegateFromCaptain(ctx, lead, "Drop the fixture", "Look at the fixture");
    await settleCrew(ctx, asker);
    await waitForIdle(h, lead.primaryThreadId, 60_000);
    const watcher = await delegateFromCaptain(ctx, lead, "Watch the cache", "Watch it [slow:120]");

    await page.resize(1440, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(workerLink(watcher.childThreadId), 20_000);
    await Bun.sleep(400);
    const faces = records(await page.eval(RINGED_FACES), "faces");
    check(
      "Ringed crew faces draw their outline as a stroke, with no CSS filter to repaint",
      faces.length > 0 && faces.every((face) => face.filter === "none" && face.stroke !== "none"),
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
    await page.waitForSelector("[data-bot-tail] [data-crew-ask]", 20_000);
    await Bun.sleep(600);
    await ctx.shot("needs-you");
    await checkInlineMotion(ctx, "needs-you in");
    const leadText = String(await page.text("[data-bot-tail] [data-bot-lead]"));
    const workersText = String(await page.text("[data-bot-tail] [data-crew-workers]"));
    check(
      "The Lead line names no worker and has no clock; the workers line says who needs you",
      leadText.trim() === "Waiting on the crew" &&
        workersText.includes(`${watcher.key} working`) &&
        workersText.includes(`${asker.key} needs you`),
      { leadText, workersText },
    );
    await checkNarrowKeys(ctx);

    await page.eval(`document.querySelector(${js(workerLink(asker.childThreadId))}).focus()`);
    const focusedLink = `document.activeElement === document.querySelector(${js(workerLink(asker.childThreadId))})`;
    check("The asking worker's link takes focus", (await page.eval(focusedLink)) === true);
    await page.eval(SAMPLE_INLINE);
    await delegateFromCaptain(ctx, lead, "Watch the logs", "Watch them [slow:120]");
    await page.waitForGone(workerLink(watcher.childThreadId), 20_000);
    await Bun.sleep(600);
    await ctx.shot("summary-changed");
    check(
      "Focus stays on the same worker's link after the summary changes",
      (await page.eval(focusedLink)) === true,
      await page.eval("document.activeElement?.outerHTML.slice(0, 160) ?? null"),
    );
    await checkInlineMotion(ctx, "worker joins");
    check(
      "Each swapped label's box fits its words at rest",
      (await page.eval(INLINE_SWAP_FITS)) === true,
    );

    await page.eval(SAMPLE_INLINE);
    await page.eval(
      `[...document.querySelectorAll("[data-bot-tail] [data-crew-ask] button")].find((b) => b.textContent.trim() === "Allow once").click()`,
    );
    await page.waitForGone("[data-bot-tail] [data-crew-ask]", 20_000);
    await Bun.sleep(800);
    const out = await checkInlineMotion(ctx, "needs-you out");
    check(
      "A leaving tail word stays on screen for several frames",
      Number(out.leaving) > 3,
      out.leaving,
    );
  },
};

export const TAIL_STREAM_SCENARIOS: ReadonlyArray<Scenario> = [
  tailFollowsStream,
  focusSurvivesSummary,
];
