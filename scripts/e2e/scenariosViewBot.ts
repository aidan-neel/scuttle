import { openProfileDialog } from "./agentRemovalUi.ts";
import { createAgent, waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { COMPOSER, js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";
import { scrollState, tallPrompt } from "./scenariosAutoScroll.ts";

const NAME = "Scroll Keeper";
const MEMORY_COUNT = 11;
const RECALLED = "Recalled memory";
const AT_BOTTOM_PX = 32;
const DIALOG = `document.querySelector('[role="dialog"]')`;

const atBottom = async (ctx: ScenarioContext, label: string) => {
  const state = await scrollState(ctx);
  ctx.check(label, Number(state.distance) <= AT_BOTTOM_PX, state);
};

const clickDialogButton = async (ctx: ScenarioContext, text: string) => {
  const button = await ctx.page.pick('[role="dialog"] button', { text });
  if (button === null) throw new Error(`The profile dialog has no "${text}" button`);
  await ctx.page.click(button);
  await Bun.sleep(600);
};

const recalledRowText = (ctx: ScenarioContext) =>
  ctx.page.eval(
    `[...${DIALOG}.querySelectorAll("li")].find((row) => row.textContent.includes(${js(RECALLED)}))?.textContent ?? ""`,
  );

const closeProfile = async (ctx: ScenarioContext) => {
  await ctx.page.click('[role="dialog"] button[aria-label="Close"]');
  await ctx.page.waitFor(`${DIALOG} === null`, 5_000);
  await Bun.sleep(400);
};

// A pointer click: the driver's click() scrolls the target into view first, which would move the
// transcript to its top where this button lives.
const clickViewBotInPlace = (ctx: ScenarioContext) =>
  ctx.page.eval(
    `[...document.querySelectorAll("article[data-turn-id]")][0].closest(".overflow-y-auto").querySelector("header button").click()`,
  );

const viewBot: Scenario = {
  id: 56,
  name: "View Scuttlehead fits the window, refreshes memory hits, and keeps the transcript at the bottom",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    await page.resize(1440, 940);
    const { agentId, primaryThreadId } = await createAgent(h, fx, NAME, { runtime: "local" });
    for (const label of ["one", "two", "three"]) {
      await h.apiOk("POST", `/api/agents/${agentId}/turns`, { prompt: tallPrompt(label, 40) });
      await waitForIdle(h, primaryThreadId);
    }
    for (let i = 1; i <= MEMORY_COUNT; i += 1) {
      await h.apiOk("POST", `/api/agents/${agentId}/memories`, {
        category: "fact",
        title: i === 1 ? RECALLED : `Memory ${i}`,
        content: i === 1 ? "The zephyr cluster deploys on Fridays." : `Detail number ${i}.`,
      });
    }

    await page.goto(ctx.url(`/bots/${agentId}`));
    await page.waitForSelector(COMPOSER, 30_000);
    await page.waitForSelector("article[data-turn-id]", 20_000);
    await Bun.sleep(800);
    await atBottom(ctx, "The transcript starts at the bottom");

    await openProfileDialog(page, NAME);
    await atBottom(ctx, "Opening Profile from the header menu keeps the transcript at the bottom");
    await clickDialogButton(ctx, `${MEMORY_COUNT} memories`);
    const layout = asRecord(
      await page.eval(`(() => {
        const dialog = ${DIALOG};
        const body = dialog.querySelector("form > .overflow-y-auto");
        const bottomOf = (text) =>
          [...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === text)
            ?.getBoundingClientRect().bottom ?? Infinity;
        return {
          viewport: innerHeight,
          dialogBottom: dialog.getBoundingClientRect().bottom,
          saveBottom: bottomOf("Save"),
          removeBottom: bottomOf("Remove Scuttlehead"),
          bodyOverflow: body ? body.scrollHeight - body.clientHeight : 0,
        };
      })()`),
      "dialogLayout",
    );
    const viewport = Number(layout.viewport);
    check(
      "With memories expanded the dialog fits inside the window",
      Number(layout.dialogBottom) <= viewport,
      layout,
    );
    check(
      "Save and Remove Scuttlehead stay on screen",
      Number(layout.saveBottom) <= viewport && Number(layout.removeBottom) <= viewport,
      layout,
    );
    check("The dialog body scrolls instead", Number(layout.bodyOverflow) > 0, layout);
    const before = String(await recalledRowText(ctx));
    check("The memory starts with 0 hits", before.includes("0 hits"), { row: before });
    await closeProfile(ctx);
    await atBottom(ctx, "Closing the dialog keeps the transcript at the bottom");

    await h.apiOk("GET", `/api/agents/${agentId}/memories?q=zephyr`);
    await clickViewBotInPlace(ctx);
    await page.waitFor(`${DIALOG} !== null`, 5_000);
    await Bun.sleep(400);
    await atBottom(ctx, "Opening View Scuttlehead from the transcript keeps it at the bottom");
    await clickDialogButton(ctx, `${MEMORY_COUNT} memories`);
    const recalled = await page
      .waitFor(
        `[...${DIALOG}.querySelectorAll("li")].some((row) => row.textContent.includes(${js(RECALLED)}) && row.textContent.includes("1 hit ·"))`,
        5_000,
      )
      .then(() => true)
      .catch(() => false);
    check("Reopening shows the recalled hit count", recalled, {
      row: await recalledRowText(ctx),
    });
    await closeProfile(ctx);
    await atBottom(ctx, "Closing View Scuttlehead keeps the transcript at the bottom");
  },
};

export const VIEW_BOT_SCENARIOS: ReadonlyArray<Scenario> = [viewBot];
