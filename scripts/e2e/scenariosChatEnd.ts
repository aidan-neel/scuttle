import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { checkEased, checkEnd, recordEnd } from "./chatEndProbe.ts";
import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import {
  COMPOSER,
  clickSidebarThread,
  openThread,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";
import { scrollState, tallPrompt } from "./scenariosAutoScroll.ts";
import { delegateFromCaptain } from "./scenariosCrew.ts";

const SCROLLER = ".scroll-fade-y:has(article[data-turn-id])";
const STREAMED_LINES = 22;
const RESTING_PX = 1;

/** Tall history, so the view has somewhere to scroll before the turn under test. */
const seededThread = async ({ h, fx }: ScenarioContext) => {
  const threadId = await createThread(h, fx, tallPrompt("seed", 40));
  await waitForIdle(h, threadId);
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: tallPrompt("more", 40) });
  await waitForIdle(h, threadId);
  return threadId;
};

type Motion = "smooth" | "reduced";

interface RecordedSend {
  readonly label: string;
  readonly prompt: string;
  readonly settleMs: number;
  readonly motion: Motion;
}

const sendRecorded = async (
  ctx: ScenarioContext,
  { label, prompt, settleMs, motion }: RecordedSend,
) => {
  await typeInComposer(ctx.page, prompt);
  await Bun.sleep(200);
  const frames = await recordEnd(ctx.page, () => ctx.page.press("Enter"), settleMs);
  checkEnd(ctx, label, frames);
  if (motion === "smooth") checkEased(ctx, label, frames);
  await ctx.shot(label.replaceAll(" ", "-"));
};

const readerLeavesAndReturns = async (ctx: ScenarioContext, threadId: string) => {
  const { h, page, check } = ctx;
  await typeInComposer(page, `${tallPrompt("reading", 12)}\n[slow:5]`);
  await page.press("Enter");
  await Bun.sleep(900);
  await page.scrollBy(SCROLLER, -500);
  await Bun.sleep(300);
  const reading = await scrollState(ctx);
  await Bun.sleep(1_200);
  const later = await scrollState(ctx);
  check(
    "Scrolling up mid-reply stops the chat from following",
    Number(reading.distance) > 300 &&
      Math.abs(Number(later.top) - Number(reading.top)) <= RESTING_PX,
    { reading, later },
  );

  await page.scrollBy(SCROLLER, 2_000);
  await waitForIdle(h, threadId);
  await Bun.sleep(400);
  const back = await scrollState(ctx);
  check("Scrolling back to the end follows again", Number(back.distance) <= RESTING_PX, back);
};

interface View {
  readonly id: number;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly motion: Motion;
}

const VIEWS: ReadonlyArray<View> = [
  { id: 98, label: "desktop", width: 1440, height: 900, motion: "smooth" },
  { id: 99, label: "narrow", width: 480, height: 800, motion: "smooth" },
  { id: 100, label: "reduced motion", width: 1440, height: 900, motion: "reduced" },
];

const threadEnd = ({ id, label, width, height, motion }: View): Scenario => ({
  id,
  name: `A thread never scrolls past the end of its content (${label})`,
  run: async (ctx) => {
    const { h, fx, page } = ctx;
    await page.emulateReducedMotion(motion === "reduced");
    await page.resize(1440, 900);
    const threadId = await seededThread(ctx);
    const elsewhere = await createThread(h, fx, "Elsewhere");
    await openThread(ctx, elsewhere);
    checkEnd(ctx, "open", await recordEnd(page, () => clickSidebarThread(page, threadId), 700));

    await page.resize(width, height);
    await Bun.sleep(500);
    await sendRecorded(ctx, {
      label: "send",
      prompt: "Short follow up [slow:1]",
      settleMs: 2_000,
      motion,
    });
    await waitForIdle(h, threadId);

    const reply = NodePath.join(h.tempRoot, `chat-end-${id}.md`);
    const lines = Array.from({ length: STREAMED_LINES }, (_, index) => `Line ${index}\n\n`);
    NodeFS.writeFileSync(reply, lines.join(""));
    await sendRecorded(ctx, {
      label: "stream",
      prompt: `Stream it [stream:${reply}]`,
      settleMs: 7_500,
      motion,
    });
    await waitForIdle(h, threadId);
    await readerLeavesAndReturns(ctx, threadId);
  },
});

const botEnd: Scenario = {
  id: 101,
  name: "A bot chat never scrolls past the end of its content as a worker's row arrives",
  run: async (ctx) => {
    const { h, fx, page } = ctx;
    const lead = await createAgent(h, fx, "Chat End Lead");
    const threadId = lead.primaryThreadId;
    await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: tallPrompt("lead", 40) });
    await waitForIdle(h, threadId);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(COMPOSER, 15_000);
    await Bun.sleep(800);

    await sendRecorded(ctx, {
      label: "bot send",
      prompt: "Short bot follow up [slow:1]",
      settleMs: 2_500,
      motion: "smooth",
    });
    await waitForIdle(h, threadId);
    const worker = await recordEnd(
      page,
      () => delegateFromCaptain(ctx, lead, "End worker", "Brief [slow:3]"),
      6_000,
    );
    checkEnd(ctx, "worker row", worker);
    checkEased(ctx, "worker row", worker);
    await ctx.shot("worker-row");
  },
};

export const CHAT_END_SCENARIOS: ReadonlyArray<Scenario> = [...VIEWS.map(threadEnd), botEnd];
