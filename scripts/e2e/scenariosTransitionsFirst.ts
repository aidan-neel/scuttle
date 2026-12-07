import { createAgent, waitForIdle, waitForRunning } from "./fixtures.ts";
import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";
import { js, typeInComposer } from "./scenarioKit.ts";
import { tallPrompt } from "./scenariosAutoScroll.ts";
import { type Matrix, openBot, textOf, transition, until } from "./transitionMatrix.ts";
import { TRACK_SELECTOR } from "./transitionProbe.ts";

const INTRO = TRACK_SELECTOR.introActions;
const TURN_ERROR = TRACK_SELECTOR.turnError;
const SCROLL_TO_END = TRACK_SELECTOR.scrollToEnd;
const WHEEL_STEP_PX = 30;
const WHEEL_STEPS = 30;

/**
 * Changes a fresh bot shows on its own first turns: the Introduce action leaving, the narrow
 * Lead face handing over, the Scroll to end button, and last, since the thread then stays failed, a failed
 * turn's error.
 */
export const firstTurnTransitions = async (ctx: Matrix) => {
  const { h, fx, page } = ctx;
  const bot = await createAgent(h, fx, ctx.reduced ? "Fresh Lead Still" : "Fresh Lead");
  const threadId = bot.primaryThreadId;
  await openBot(ctx, bot.agentId);

  await typeInComposer(page, "Say hi [slow:2]");
  await transition(ctx, "The first prompt lands and the Introduce action leaves", async () => {
    await until(ctx, `${textOf(INTRO)}.includes(${js("Introduce")})`, 5_000);
    await page.press("Enter");
    await until(ctx, `!${textOf(INTRO)}.includes(${js("Introduce")})`, 10_000);
    await waitForIdle(h, threadId);
    await Bun.sleep(1_000);
  });

  await page.resize(800, 900);
  await Bun.sleep(600);
  await typeInComposer(page, "Answer narrow [slow:2]");
  await transition(
    ctx,
    "At 800px a prompt lands and the Lead's face fades over to its work row",
    async () => {
      await page.press("Enter");
      await waitForRunning(h, threadId);
      await waitForIdle(h, threadId);
      await Bun.sleep(1_000);
    },
  );
  await page.resize(1440, 900);
  await Bun.sleep(600);

  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: tallPrompt("Long notes", 80) });
  await waitForIdle(h, threadId);
  await Bun.sleep(1_000);
  await transition(ctx, "Scrolling up shows the Scroll to end button", async () => {
    for (let step = 0; step < WHEEL_STEPS; step += 1) {
      await page.scrollBy(TRANSCRIPT_SCROLLER, -WHEEL_STEP_PX);
      await Bun.sleep(30);
    }
    await page.waitForSelector(SCROLL_TO_END, 5_000);
    await Bun.sleep(700);
  });
  await transition(ctx, "Scroll to end returns to the bottom and the button leaves", async () => {
    await page.click(`${SCROLL_TO_END} button`);
    await page.waitForGone(SCROLL_TO_END, 5_000);
    await Bun.sleep(900);
  });

  await typeInComposer(page, "Break the build [fail]");
  await transition(ctx, "A failed turn ends and its error reveals", async () => {
    await page.press("Enter");
    await page.waitForSelector(TURN_ERROR, 15_000);
    await Bun.sleep(1_000);
  });
};
