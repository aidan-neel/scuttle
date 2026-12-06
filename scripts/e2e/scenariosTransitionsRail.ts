import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, waitForIdle } from "./fixtures.ts";
import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";
import { js } from "./scenarioKit.ts";
import { type Matrix, openBot, transition } from "./transitionMatrix.ts";
import { type FrameWatch, startFrameWatch, stopFrameWatch } from "./transitionProbe.ts";

const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Close live crew rail"]';
const RAIL = "[data-crew-rail]";

const LONG_REPLY = Array.from(
  { length: 14 },
  (_, i) =>
    `Section ${i + 1}. The sync worker batches thread, issue and settings writes, retries a failed batch with backoff, and records every attempt so a reader can trace why a write landed late. Each retry keeps its original order, and a batch that keeps failing parks in the outbox until the next reconnect drains it.`,
).join("\n\n");

/**
 * The paragraph the reader is on, the lowest one fully in view when the change starts, keeps
 * `edge` on screen within 2px: its top partway up the reply, its bottom at the transcript's end,
 * where the end stays put. With `paced`, no paragraph in view moves more than 40px between two
 * frames either, however long the frame took, the way the matrix counts a step out of rest.
 */
const readerParagraphStill = (edge: "top" | "bottom", paced: boolean): FrameWatch => ({
  label: paced
    ? `the paragraph the reader is on keeps its ${edge} still and no paragraph jumps`
    : `the paragraph the reader is on keeps its ${edge} still`,
  motionOnly: false,
  source: `(() => {
    const BLOCKS = "article[data-turn-id] .response-prose :is(p, li, pre, h1, h2, h3, blockquote)";
    const last = new Map();
    let line = null;
    let base = 0;
    let reported = 0;
    return () => {
      const scroller = document.querySelector(${js(TRANSCRIPT_SCROLLER)});
      if (scroller === null) return { seen: false, problem: null };
      const view = scroller.getBoundingClientRect();
      let problem = null;
      for (const block of scroller.querySelectorAll(BLOCKS)) {
        const r = block.getBoundingClientRect();
        const shown = r.bottom > view.top && r.top < view.bottom;
        const was = last.get(block);
        last.set(block, shown ? r.top : null);
        if (!${paced} || !shown || was === undefined || was === null) continue;
        if (Math.abs(r.top - was) > 40 && problem === null) {
          problem = "a paragraph jumped " + (r.top - was).toFixed(1) + "px in one frame";
        }
      }
      if (line === null) {
        line = [...scroller.querySelectorAll(BLOCKS)].findLast((el) => {
          const r = el.getBoundingClientRect();
          return r.height > 0 && r.top >= view.top && r.bottom <= view.bottom;
        }) ?? null;
        if (line === null) return { seen: false, problem };
        base = line.getBoundingClientRect()[${js(edge)}];
      }
      if (!line.isConnected) return { seen: false, problem: "the reader's paragraph left the page" };
      const moved = line.getBoundingClientRect()[${js(edge)}] - base;
      if (problem === null && Math.abs(moved) > 2 && Math.abs(moved) >= reported + 10) {
        reported = Math.abs(moved);
        problem = "the reader's paragraph ${edge} moved " + moved.toFixed(1) + "px";
      }
      return { seen: true, problem };
    };
  })()`,
});

const restsAtEnd = `(() => {
  const box = document.querySelector(${js(TRANSCRIPT_SCROLLER)});
  return box !== null && box.scrollHeight - box.clientHeight - box.scrollTop <= 1;
})()`;

/** One rail toggle over the reply, held to the matrix's rules and to the reader's paragraph. */
const toggleOver = async (
  ctx: Matrix,
  title: string,
  atEnd: boolean,
  toggle: () => Promise<void>,
) => {
  const name = ctx.reduced ? `Reduced motion · ${title}` : title;
  const watch = readerParagraphStill(atEnd ? "bottom" : "top", !ctx.reduced);
  await startFrameWatch(ctx.page, watch);
  await transition(ctx, title, toggle, { settlesOnce: true });
  const report = await stopFrameWatch(ctx.page);
  const detail = report.seen === 0 ? ["never caught the change mid-way"] : report.problems;
  const ok = report.seen > 0 && report.problems.length === 0;
  ctx.check(`${name}: ${watch.label}`, ok, detail);
  if (!ok) ctx.failures.push(`${name} | ${watch.label} | worst: ${detail[0]}`);
  if (!atEnd) return;

  const stays = (await ctx.page.eval(restsAtEnd)) === true;
  ctx.check(`${name}: the transcript still rests at its end`, stays);
  if (!stays) ctx.failures.push(`${name} | left the transcript's end`);
};

/** Opens and closes the rail at 1280, first resting at the transcript's end, then partway up. */
const railOverReply = async (ctx: Matrix, kind: string) => {
  const { page } = ctx;
  for (const where of ["at the end", "partway up"] as const) {
    const atEnd = where === "at the end";
    if (!atEnd) {
      for (let step = 0; step < 4; step += 1) {
        await page.scrollBy(TRANSCRIPT_SCROLLER, -120);
        await Bun.sleep(60);
      }
      await Bun.sleep(900);
    }
    const over = `at 1280 over a ${kind} long reply, ${where}`;
    await toggleOver(ctx, `The rail opens ${over}`, atEnd, async () => {
      await page.click(SHOW_RAIL);
      await page.waitForSelector(RAIL, 5_000);
      await Bun.sleep(1_200);
    });
    const shot = `rail-${kind}-reply-${atEnd ? "end" : "up"}${ctx.reduced ? "-reduced" : ""}`;
    await ctx.shot(shot);
    await toggleOver(ctx, `The rail closes ${over}`, atEnd, async () => {
      await page.click(HIDE_RAIL);
      await page.waitForGone(RAIL, 5_000);
      await Bun.sleep(1_200);
    });
  }
};

/**
 * The rail rewraps a long reply: one that had settled before the page opened, laid out as is,
 * and one that arrived while it was open, whose height eases to each new layout.
 */
export const railOverLongReplies = async (ctx: Matrix) => {
  const { h, fx, page } = ctx;
  const replyPath = NodePath.join(h.tempRoot, "long-reply.md");
  NodeFS.writeFileSync(replyPath, LONG_REPLY);
  const prompt = `Write it up [paste:${replyPath}]`;

  const settled = await createAgent(h, fx, "Settled Reply Lead");
  await h.apiOk("POST", `/api/threads/${settled.primaryThreadId}/turns`, { prompt });
  await waitForIdle(h, settled.primaryThreadId);
  await openBot(ctx, settled.agentId);
  await page.resize(1280, 800);
  await Bun.sleep(900);
  await railOverReply(ctx, "settled");

  const streamed = await createAgent(h, fx, "Streamed Reply Lead");
  await openBot(ctx, streamed.agentId);
  await page.resize(1280, 800);
  await Bun.sleep(600);
  await h.apiOk("POST", `/api/threads/${streamed.primaryThreadId}/turns`, { prompt });
  await waitForIdle(h, streamed.primaryThreadId);
  await Bun.sleep(1_500);
  await railOverReply(ctx, "streamed");
};
