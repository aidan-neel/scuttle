import {
  type CardMotion,
  cardMotion,
  PERMISSION_CARD,
  startApprovalFrames,
  stopApprovalFrames,
} from "./approvalCardProbe.ts";
import { type EndFrame, recordEnd } from "./chatEndProbe.ts";
import { createAgent, createThread, getThreadDetail, turnsOf, waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { MIN_TRAVEL_MS } from "./questionMotionProbe.ts";
import {
  COMPOSER,
  js,
  mcpDirective,
  type Scenario,
  type ScenarioContext,
  within,
} from "./scenarioKit.ts";

const PREFERENCES = "scuttle.preferences.v1";
const ASK = "Check the push [permission]";
/** A lead that has spoken before it asks, so only the card moves when it is answered. */
const LEAD_ASK = `Check the push ${mcpDirective("scuttle_send_to_user", { message: "Checking the push." })}[permission]`;
/** No reply text before the request, so the card is the first row of its turn. */
const SILENT_ASK = "[silent] [permission]";
/** The furthest the rows after the card may move in one painted frame. */
const FOLLOW_STEP_PX = 24;
/** The scroller's own padding under the last thing in it, plus rounding. */
const REST_BLANK_PX = 42;
const SHIFT_LIMIT = 0.005;
const SPAN_TOLERANCE_PX = 2;

type Theme = "obsidian" | "daylight";
type Answer = "Allow once" | "Reject";
type Viewport = readonly [width: number, height: number];

const DESKTOP: Viewport = [1440, 900];
const PHONE: Viewport = [390, 844];

const openIn = async (ctx: ScenarioContext, path: string, theme: Theme, [w, h]: Viewport) => {
  const { page } = ctx;
  if ((await page.eval("location.protocol")) === "about:") await page.goto(ctx.url("/"));
  await page.eval(
    `localStorage.setItem(${js(PREFERENCES)}, JSON.stringify({ theme: ${js(theme)} }))`,
  );
  await page.resize(w, h);
  await page.goto(ctx.url(path));
  await page.waitForSelector(COMPOSER, 20_000);
  await Bun.sleep(900);
};

/** Sends a prompt that asks for permission and samples the card's arrival. */
const ask = async (ctx: ScenarioContext, threadId: string, prompt = ASK) => {
  const { h, page } = ctx;
  await startApprovalFrames(page);
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt });
  await page.waitForSelector(PERMISSION_CARD, 15_000);
  await Bun.sleep(900);
  const { frames, shifts } = await stopApprovalFrames(page);
  const id = await page.eval(
    `document.querySelector("${PERMISSION_CARD}[data-approval-id]")?.dataset.approvalId`,
  );

  return { arrival: cardMotion(frames, shifts, "arrive"), approvalId: String(id) };
};

interface Leave {
  readonly motion: CardMotion;
  /** The chat was scrolled when the card was answered, so its end follows the card. */
  readonly scrolled: boolean;
  readonly restBlankPx: number;
}

const leaveOf = (motion: CardMotion, end: ReadonlyArray<EndFrame>): Leave => ({
  motion,
  scrolled: (end[0]?.top ?? 0) > 0,
  restBlankPx: Math.round(end.at(-1)?.blank ?? Number.NaN),
});

/** Answers the card, by its button or a key, and samples its exit until it is gone. */
const answer = async (ctx: ScenarioContext, how: Answer | "Enter" | "Escape") => {
  const { page } = ctx;
  const button =
    how === "Enter" || how === "Escape"
      ? null
      : await page.pick(`${PERMISSION_CARD} button`, { text: how, exact: true });
  await startApprovalFrames(page);
  const end = await recordEnd(
    page,
    async () => {
      if (button !== null) await page.click(button);
      else await page.press(how);
      await page.waitForGone(PERMISSION_CARD, 10_000);
    },
    600,
  );
  const { frames, shifts } = await stopApprovalFrames(page);

  return leaveOf(cardMotion(frames, shifts, "leave"), end);
};

const checkSpan = async (ctx: ScenarioContext, label: string, desktop: boolean) => {
  const span = asRecord(
    await ctx.page.eval(`(() => {
      const box = (el) => {
        const rect = el?.getBoundingClientRect();
        return rect ? [rect.left, rect.width] : [0, 0];
      };
      const surface = document.querySelector(${js(PERMISSION_CARD)})?.closest("[data-card-surface]");
      const turns = document.querySelectorAll("article[data-turn-id]");
      return {
        card: box(surface),
        column: box(turns[turns.length - 1]),
        composer: box(document.querySelector("form:has([data-composer-input])")),
      };
    })()`),
    "span",
  );
  const [cardLeft = 0, cardWidth = 0] = (span.card as Array<number>) ?? [];
  const [columnLeft = 0, columnWidth = 0] = (span.column as Array<number>) ?? [];
  const [composerLeft = 0, composerWidth = 0] = (span.composer as Array<number>) ?? [];
  ctx.check(
    `${label}: the card spans the message column`,
    within(cardLeft, columnLeft, SPAN_TOLERANCE_PX) &&
      within(cardWidth, columnWidth, SPAN_TOLERANCE_PX),
    span,
  );
  if (!desktop) return;
  ctx.check(
    `${label}: the card lines up with the composer's edges`,
    within(cardLeft, composerLeft, SPAN_TOLERANCE_PX) &&
      within(cardWidth, composerWidth, SPAN_TOLERANCE_PX),
    span,
  );
};

const checkArrival = (ctx: ScenarioContext, label: string, motion: CardMotion) => {
  ctx.note(`${label} arrive ${JSON.stringify(motion)}`);
  ctx.check(
    `${label}: the card opens without shrinking back, never clipped while visible`,
    motion.wrongWay === 0 && motion.clippedVisible === 0 && motion.composerStep <= 1,
    motion,
  );
};

/**
 * A chat that fits its view keeps the prompt still as the card leaves. One that is scrolled keeps
 * its end in place instead, so what is above only ever comes down, by at most `stepPx` a frame.
 */
const checkAbove = (ctx: ScenarioContext, label: string, leave: Leave, stepPx: number) => {
  const { motion, scrolled, restBlankPx } = leave;
  const allowedPx = scrolled ? stepPx : 1;
  ctx.check(
    `${label}: the prompt above ${scrolled ? "only comes down with the card" : "stays still"}`,
    motion.aboveStep <= allowedPx && motion.aboveUp <= 1,
    leave,
  );
  ctx.check(`${label}: no blank space stays under the chat`, restBlankPx <= REST_BLANK_PX, leave);
};

const checkLeave = (ctx: ScenarioContext, label: string, leave: Leave) => {
  const { motion } = leave;
  ctx.note(`${label} leave ${JSON.stringify(leave)}`);
  ctx.check(
    `${label}: the card closes over several frames, shrinking steadily to nothing before removal`,
    motion.ms >= MIN_TRAVEL_MS && motion.wrongWay === 0 && motion.lastHeight <= 1,
    motion,
  );
  ctx.check(
    `${label}: no frame shows the card cut off by its clip`,
    motion.clippedVisible === 0,
    motion,
  );
  ctx.check(
    `${label}: what follows rides up at most ${FOLLOW_STEP_PX}px a frame and never jumps at removal`,
    motion.followStep <= FOLLOW_STEP_PX && motion.removalJump <= 1,
    motion,
  );
  ctx.check(
    `${label}: the composer stays still, with no layout shift`,
    motion.composerStep <= 1 && motion.shift <= SHIFT_LIMIT,
    motion,
  );
  checkAbove(ctx, label, leave, FOLLOW_STEP_PX);
};

const checkReducedLeave = (ctx: ScenarioContext, label: string, leave: Leave) => {
  const { motion } = leave;
  ctx.note(`${label} leave ${JSON.stringify(leave)}`);
  const heights = new Set(motion.heights.split(",").filter((h) => h.length > 0));
  ctx.check(
    `${label}: the card keeps its height until it is removed in one step, never clipped`,
    heights.size <= 1 && motion.clippedVisible === 0,
    motion,
  );
  ctx.check(`${label}: the composer stays still`, motion.composerStep <= 1, motion);
  checkAbove(ctx, label, leave, motion.lastHeight + 1);
};

const selectedOption = async (ctx: ScenarioContext, threadId: string, approvalId: string) => {
  const approvals = turnsOf(await getThreadDetail(ctx.h, threadId)).flatMap((turn) =>
    Array.isArray(turn.approvals) ? turn.approvals.map((a) => asRecord(a, "approval")) : [],
  );
  return approvals.find((approval) => approval.id === approvalId)?.selectedOptionId;
};

const leadCard = async (ctx: ScenarioContext) => {
  const { h, fx } = ctx;
  const lead = await createAgent(h, fx, "Approval Lead");
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt: "Say hello" });
  await waitForIdle(h, lead.primaryThreadId);
  await h.apiOk("PATCH", `/api/threads/${lead.primaryThreadId}`, {
    runtimeMode: "approval-required",
  });

  const runs = [
    ["obsidian", DESKTOP, "Allow once"],
    ["obsidian", PHONE, "Reject"],
    ["daylight", DESKTOP, "Reject"],
    ["daylight", PHONE, "Allow once"],
  ] as const;
  for (const [theme, viewport, choice] of runs) {
    const label = `Lead ${theme} ${viewport[0]}`;
    await openIn(ctx, `/bots/${lead.agentId}`, theme, viewport);
    const { arrival } = await ask(ctx, lead.primaryThreadId, LEAD_ASK);
    checkArrival(ctx, label, arrival);

    await checkSpan(ctx, label, viewport === DESKTOP);
    await ctx.shot(`lead-${theme}-${viewport[0]}`);

    checkLeave(ctx, `${label} ${choice}`, await answer(ctx, choice));
    await waitForIdle(h, lead.primaryThreadId);
  }
};

const threadCard = async (ctx: ScenarioContext) => {
  const { h, fx, page } = ctx;
  const thread = await createThread(h, fx, "Say hello", { runtimeMode: "approval-required" });
  await waitForIdle(h, thread);

  await openIn(ctx, `/threads/${thread}`, "daylight", PHONE);
  const first = await ask(ctx, thread, SILENT_ASK);
  checkArrival(ctx, "Thread daylight 390 first row", first.arrival);

  await checkSpan(ctx, "Thread daylight 390", false);
  await ctx.shot("thread-daylight-390");

  checkLeave(ctx, "Thread daylight 390 first row Allow once", await answer(ctx, "Allow once"));
  await waitForIdle(h, thread);

  await openIn(ctx, `/threads/${thread}`, "obsidian", DESKTOP);
  for (const key of ["Escape", "Enter"] as const) {
    const { approvalId } = await ask(ctx, thread);
    await page.focus(PERMISSION_CARD);
    await page.press("Tab");
    await Bun.sleep(500);
    if (key === "Escape") {
      await checkSpan(ctx, "Thread obsidian 1440", true);
      await ctx.shot("thread-obsidian-1440-keyboard");
    }
    checkLeave(ctx, `Thread ${key}`, await answer(ctx, key));
    await waitForIdle(h, thread);
    const picked = await selectedOption(ctx, thread, approvalId);
    ctx.check(
      `${key} inside the card answers ${key === "Enter" ? "Allow once" : "Reject"}`,
      picked === (key === "Enter" ? "allow" : "reject"),
      picked,
    );
  }

  await page.emulateReducedMotion(true);
  const reduced = await ask(ctx, thread);
  checkReducedLeave(ctx, "Reduced motion Allow once", await answer(ctx, "Allow once"));
  ctx.note(`Reduced motion arrive ${JSON.stringify(reduced.arrival)}`);
  await waitForIdle(h, thread);
  await page.emulateReducedMotion(false);
};

const approvalCard: Scenario = {
  id: 84,
  name: "Approval card spans the column and leaves without clipping or shifting",
  run: async (ctx) => {
    await leadCard(ctx);
    await threadCard(ctx);
    await ctx.page.resize(...DESKTOP);
  },
};

export const APPROVAL_CARD_SCENARIOS: ReadonlyArray<Scenario> = [approvalCard];
