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

const MEMORIES_LIST = `document.querySelector('ul[aria-label="Memories"]')`;

const atBottom = async (ctx: ScenarioContext, label: string) => {
  const state = await scrollState(ctx);
  ctx.check(label, Number(state.distance) <= AT_BOTTOM_PX, state);
};

const recalledRowText = (ctx: ScenarioContext) =>
  ctx.page.eval(
    `[...(${MEMORIES_LIST}?.querySelectorAll("li") ?? [])].find((row) => row.textContent.includes(${js(RECALLED)}))?.textContent ?? ""`,
  );

const openAllMemories = async ({ page, url }: ScenarioContext) => {
  await page.goto(url("/settings/context"));
  await page.waitFor(`${MEMORIES_LIST}?.querySelector("li") != null`, 15_000);
  await page.waitFor(
    `(() => {
      if (${MEMORIES_LIST}.querySelectorAll("li").length === ${MEMORY_COUNT}) return true;
      [...document.querySelectorAll("button")].find((el) => /^Show \\d+ more$/.test(el.textContent.trim()))?.click();
      return false;
    })()`,
    15_000,
  );
};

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
  name: "View agent fits the window, keeps the transcript at the bottom, and Settings refreshes memory hits",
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
    const layout = asRecord(
      await page.eval(`(() => {
        const dialog = ${DIALOG};
        const bottomOf = (text) =>
          [...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === text)
            ?.getBoundingClientRect().bottom ?? Infinity;
        const text = dialog.textContent ?? "";
        return {
          viewport: innerHeight,
          dialogBottom: dialog.getBoundingClientRect().bottom,
          saveBottom: bottomOf("Save"),
          removeBottom: bottomOf("Remove agent"),
          hasGlobalContext: text.includes("Global Scuttle Context"),
          hasMemories: text.includes("Memories"),
        };
      })()`),
      "dialogLayout",
    );
    const viewport = Number(layout.viewport);
    check(
      "The profile dialog fits inside the window",
      Number(layout.dialogBottom) <= viewport,
      layout,
    );
    check(
      "Save and Remove agent stay on screen",
      Number(layout.saveBottom) <= viewport && Number(layout.removeBottom) <= viewport,
      layout,
    );
    check(
      "Profile dialog omits Global Scuttle Context and Memories",
      layout.hasGlobalContext === false && layout.hasMemories === false,
      layout,
    );
    await closeProfile(ctx);
    await atBottom(ctx, "Closing the dialog keeps the transcript at the bottom");

    await clickViewBotInPlace(ctx);
    await page.waitFor(`${DIALOG} !== null`, 5_000);
    await Bun.sleep(400);
    await atBottom(ctx, "Opening View agent from the transcript keeps it at the bottom");
    await closeProfile(ctx);
    await atBottom(ctx, "Closing View agent keeps the transcript at the bottom");

    await openAllMemories(ctx);
    const contextOnByDefault = await page.eval(
      `document.querySelector('[role="switch"][aria-label=${js(`Global Scuttle Context for ${NAME}`)}]')?.getAttribute("aria-checked") === "true"`,
    );
    check("Global Scuttle Context is enabled by default in Settings", contextOnByDefault === true);
    const before = String(await recalledRowText(ctx));
    check(
      "An unused memory claims no use in Settings",
      before.includes(RECALLED) && !before.includes("Used"),
      { row: before },
    );

    await h.apiOk("GET", `/api/agents/${agentId}/memories?q=zephyr`);
    await page.goto(ctx.url(`/bots/${agentId}`));
    await page.waitForSelector(COMPOSER, 30_000);
    await openAllMemories(ctx);
    const recalled = await page
      .waitFor(
        `[...(${MEMORIES_LIST}?.querySelectorAll("li") ?? [])].some((row) => row.textContent.includes(${js(RECALLED)}) && row.textContent.includes("Used once"))`,
        15_000,
      )
      .then(() => true)
      .catch(() => false);
    check("Reopening Settings shows the memory was used once", recalled, {
      row: await recalledRowText(ctx),
    });
  },
};

export const VIEW_BOT_SCENARIOS: ReadonlyArray<Scenario> = [viewBot];
