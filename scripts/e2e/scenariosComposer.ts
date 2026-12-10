import type { Page } from "./cdpDriver.ts";
import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import {
  clickSidebarThread,
  COMPOSER,
  COMPOSER_HISTORY_KEY,
  composerText,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";

const clearComposer = async (page: Page) => {
  await page.click(COMPOSER);
  await page.press("a", ["Control"]);
  await page.press("Backspace");
};

const arrow = async (page: Page, key: "ArrowUp" | "ArrowDown") => {
  await page.press(key);
  await Bun.sleep(120);
  return composerText(page);
};

const reload = async (ctx: ScenarioContext, path: string) => {
  await ctx.page.goto(ctx.url(path));
  await ctx.page.waitForSelector(COMPOSER, 20_000);
  await Bun.sleep(500);
  return composerText(ctx.page);
};

const send = async (ctx: ScenarioContext, threadId: string, prompt: string) => {
  await typeInComposer(ctx.page, prompt);
  await ctx.page.press("Enter");
  await ctx.page.waitFor(
    `(document.querySelector(${js(COMPOSER)})?.innerText ?? "").trim() === ""`,
  );
  await ctx.page.waitFor(`document.querySelector("main")?.innerText.includes(${js(prompt)})`);
  await waitForIdle(ctx.h, threadId);
};

const historyCycling: Scenario = {
  id: 22,
  name: "Composer history cycles several prompts and returns to the unsent draft",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const id = await createThread(h, fx, "History cycling");
    await waitForIdle(h, id);
    await openThread(ctx, id);
    await page.eval(`localStorage.removeItem(${js(COMPOSER_HISTORY_KEY)})`);
    for (const prompt of ["alpha prompt", "bravo prompt", "charlie prompt"])
      await send(ctx, id, prompt);

    await typeInComposer(page, "unsent draft");
    const up = [
      await arrow(page, "ArrowUp"),
      await arrow(page, "ArrowUp"),
      await arrow(page, "ArrowUp"),
      await arrow(page, "ArrowUp"),
    ];
    check(
      "ArrowUp walks newest to oldest and stops at the oldest",
      up.join("|") === "charlie prompt|bravo prompt|alpha prompt|alpha prompt",
      up,
    );
    const down = [
      await arrow(page, "ArrowDown"),
      await arrow(page, "ArrowDown"),
      await arrow(page, "ArrowDown"),
      await arrow(page, "ArrowDown"),
    ];
    check(
      "ArrowDown walks back and restores the unsent draft",
      down.join("|") === "bravo prompt|charlie prompt|unsent draft|unsent draft",
      down,
    );

    await clearComposer(page);
    await page.type("line one");
    await page.press("Enter", ["Shift"]);
    await page.type("line two");
    const moved = await arrow(page, "ArrowUp");
    check(
      "ArrowUp on the last line of a multi-line draft only moves the caret",
      moved.includes("line one") && moved.includes("line two"),
      moved,
    );
    const recalled = await arrow(page, "ArrowUp");
    check("ArrowUp on the first line recalls history", recalled === "charlie prompt", recalled);
    const restored = await arrow(page, "ArrowDown");
    check(
      "ArrowDown restores both lines of the draft",
      /^line one\n+line two$/.test(restored),
      restored,
    );

    await clearComposer(page);
    await page.type("kept while browsing");
    await arrow(page, "ArrowUp");
    const afterBrowse = await reload(ctx, `/threads/${id}`);
    check(
      "Reload while browsing history keeps the draft, not the recalled prompt",
      afterBrowse === "kept while browsing",
      afterBrowse,
    );
    await ctx.shot("history");
  },
};

const draftDurability: Scenario = {
  id: 23,
  name: "Per-thread and agent drafts survive immediate switches and reloads",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const first = await createThread(h, fx, "Durable draft one");
    const second = await createThread(h, fx, "Durable draft two");
    await Promise.all([waitForIdle(h, first), waitForIdle(h, second)]);
    await openThread(ctx, first);
    await clearComposer(page);
    await page.type("typed right before reload");
    const immediate = await reload(ctx, `/threads/${first}`);
    check(
      "Draft typed just before a reload is restored",
      immediate === "typed right before reload",
      immediate,
    );

    await clearComposer(page);
    await page.type("draft A");
    await clickSidebarThread(page, second);
    check("Second thread starts with its own empty draft", (await composerText(page)) === "");
    await typeInComposer(page, "draft B");
    await clickSidebarThread(page, first);
    const back = await composerText(page);
    check("First draft survives an immediate switch", back === "draft A", back);
    const reloadedFirst = await reload(ctx, `/threads/${first}`);
    check("First draft survives a reload", reloadedFirst === "draft A", reloadedFirst);
    const reloadedSecond = await reload(ctx, `/threads/${second}`);
    check("Second draft survives a reload", reloadedSecond === "draft B", reloadedSecond);

    await page.click(COMPOSER);
    await page.press("Enter");
    await page.waitFor(`(document.querySelector(${js(COMPOSER)})?.innerText ?? "").trim() === ""`);
    await page.waitFor(`document.querySelector("main")?.innerText.includes("draft B")`);
    await waitForIdle(h, second);
    const sent = await reload(ctx, `/threads/${second}`);
    check("A sent draft does not come back after reload", sent === "", sent);

    const { agentId } = await createAgent(h, fx, "Draft Keeper");
    await page.goto(ctx.url(`/bots/${agentId}`));
    await page.waitForSelector(COMPOSER, 20_000);
    await Bun.sleep(400);
    await typeInComposer(page, "agent draft");
    const agentDraft = await reload(ctx, `/bots/${agentId}`);
    check("Agent composer draft survives a reload", agentDraft === "agent draft", agentDraft);
    const untouched = await reload(ctx, `/threads/${first}`);
    check("Agent draft does not leak into a thread", untouched === "draft A", untouched);
    await ctx.shot("drafts");
  },
};

export const COMPOSER_SCENARIOS: ReadonlyArray<Scenario> = [historyCycling, draftDurability];
