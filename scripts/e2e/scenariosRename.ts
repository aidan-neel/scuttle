import type { Page } from "./cdpDriver.ts";
import { createThread, getThreadDetail, threadOf, waitForIdle } from "./fixtures.ts";
import { asBoolean, getString } from "./json.ts";
import {
  COMPOSER,
  js,
  LOCATION,
  openThread,
  openThreadsAsTabs,
  type Scenario,
  type ScenarioContext,
  TAB,
} from "./scenarioKit.ts";

const TITLE_INPUT = '[role="dialog"] input[aria-label="Thread title"]';

const SAVE = '[role="dialog"] button[type="submit"]';

const rowOf = (threadId: string) => `li[data-thread-id=${js(threadId)}]`;

const serverThread = async (ctx: ScenarioContext, threadId: string) => {
  const thread = threadOf(await getThreadDetail(ctx.h, threadId));
  return { title: getString(thread, "title"), updatedAt: getString(thread, "updatedAt") };
};

const sidebarTitle = (page: Page, threadId: string) =>
  page.eval(
    `document.querySelector(${js(`${rowOf(threadId)} button`)})?.getAttribute("aria-label")`,
  );

const sidebarShows = (page: Page, threadId: string, title: string) =>
  page.waitFor(
    `document.querySelector(${js(`${rowOf(threadId)} button`)})?.getAttribute("aria-label") === ${js(title)}`,
    5_000,
  );

const tabTitles = (page: Page) =>
  page.eval(`[...document.querySelectorAll(${js(TAB)})].map((tab) => tab.textContent.trim())`);

const sidebarOrder = (page: Page) =>
  page.eval(
    `[...document.querySelectorAll("li[data-thread-id]")].map((li) => li.dataset.threadId)`,
  );

const chooseMenuItem = async (page: Page, label: string) => {
  await page.waitFor(
    `[...document.querySelectorAll('[role="menuitem"]')].some((el) => el.textContent.trim() === ${js(label)})`,
    3_000,
  );
  const item = await page.pick('[role="menuitem"]', { text: label, exact: true });
  if (item !== null) await page.click(item);
};

const editorState = (page: Page) =>
  page.eval(`(() => {
    const input = document.querySelector(${js(TITLE_INPUT)});
    if (!input) return null;
    return {
      focused: document.activeElement === input,
      selected: input.selectionStart === 0 && input.selectionEnd === input.value.length,
    };
  })()`);

const afterFrames = (page: Page, frames: number) =>
  page.eval(`new Promise((resolve) => {
    let left = ${frames};
    const tick = () => (--left <= 0 ? resolve(true) : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
  })`);

const holdsFocus = async (page: Page) => {
  await afterFrames(page, 12);
  return JSON.stringify(await editorState(page)).includes('"focused":true,"selected":true');
};

const pressFromLocationChip = async (page: Page, selector: string, button: "left" | "right") => {
  await page.focus(LOCATION);
  await page.eval(
    `document.addEventListener("mousedown", (event) => event.preventDefault(), { capture: true, once: true })`,
  );
  await page.click(selector, button);
};

const focusIsOn = async (page: Page, selector: string) =>
  asBoolean(
    await page.eval(`document.activeElement === document.querySelector(${js(selector)})`),
    "focus is on selector",
  );

const titleLength = (page: Page) =>
  page.eval(`(() => {
    const input = document.querySelector(${js(TITLE_INPUT)});
    return { length: input?.value.length ?? null, maxLength: input?.maxLength ?? null };
  })()`);

const replaceTitle = async (page: Page, text: string) => {
  await page.eval(`document.querySelector(${js(TITLE_INPUT)}).select()`);
  await page.type(text);
};

const renameThreads: Scenario = {
  id: 59,
  name: "Threads rename in a dialog from the sidebar menus and the tab menu, live and persisted",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const first = await createThread(h, fx, "Rename target from the sidebar");
    const second = await createThread(h, fx, "Rename target from the tab bar");
    await Promise.all([waitForIdle(h, first), waitForIdle(h, second)]);
    await openThread(ctx, first);
    await page.eval("localStorage.clear()");
    await openThreadsAsTabs(ctx, [first, second]);
    const before = await serverThread(ctx, first);
    const order = await sidebarOrder(page);

    await pressFromLocationChip(page, `${rowOf(first)} button`, "right");
    await chooseMenuItem(page, "Rename thread");
    await page.waitForSelector(TITLE_INPUT, 3_000);
    await afterFrames(page, 12);
    const editor = await editorState(page);
    check("Rename opens a dialog with a title field", editor !== null, editor);
    check(
      "The field keeps focus after the menu closes and selects the whole title",
      JSON.stringify(editor).includes('"focused":true,"selected":true'),
      editor,
    );
    await ctx.shot("sidebar-renaming");
    await page.type("Renamed from the sidebar");
    await page.press("Enter");
    await page.waitForGone(TITLE_INPUT, 3_000);
    check(
      "Enter returns focus to the sidebar row",
      await focusIsOn(page, `${rowOf(first)} button`),
    );
    await sidebarShows(page, first, "Renamed from the sidebar");
    const renamed = await serverThread(ctx, first);
    check(
      "Enter saves the new title on the server",
      renamed.title === "Renamed from the sidebar",
      renamed,
    );
    check("Renaming keeps the thread's updatedAt", renamed.updatedAt === before.updatedAt, {
      before,
      renamed,
    });
    check(
      "The sidebar order does not change after a rename",
      JSON.stringify(await sidebarOrder(page)) === JSON.stringify(order),
    );
    const tabs = await tabTitles(page);
    check(
      "The tab shows the new title live",
      JSON.stringify(tabs).includes("Renamed from the sidebar"),
      tabs,
    );

    await page.click(rowOf(first), "right");
    await chooseMenuItem(page, "Rename thread");
    await page.waitForSelector(TITLE_INPUT, 3_000);
    await afterFrames(page, 12);
    await replaceTitle(page, "Discard this title");
    await page.press("Escape");
    await page.waitForGone(TITLE_INPUT, 3_000);
    check(
      "Escape returns focus to the sidebar row",
      await focusIsOn(page, `${rowOf(first)} button`),
    );
    check(
      "Escape cancels without saving",
      (await serverThread(ctx, first)).title === "Renamed from the sidebar" &&
        (await sidebarTitle(page, first)) === "Renamed from the sidebar",
    );

    const options = `[aria-label=${js("Renamed from the sidebar options")}]`;
    await page.eval(
      `document.querySelector(${js(options)}).parentElement.style.pointerEvents = "auto"`,
    );
    await pressFromLocationChip(page, options, "left");
    await chooseMenuItem(page, "Rename thread");
    await page.waitForSelector(TITLE_INPUT, 3_000);
    check(
      "Rename from the options menu keeps the field focused after the location chip had focus",
      await holdsFocus(page),
      await editorState(page),
    );
    await page.press("Escape");
    await page.waitForGone(TITLE_INPUT, 3_000);

    await page.focus(options);
    await page.press("Enter");
    await chooseMenuItem(page, "Rename thread");
    await page.waitForSelector(TITLE_INPUT, 3_000);
    await afterFrames(page, 12);
    await replaceTitle(page, "   ");
    await page.press("Enter");
    await afterFrames(page, 6);
    check(
      "A blank title from the options menu cannot be saved",
      (await page.exists(TITLE_INPUT)) &&
        (await page.eval(`document.querySelector(${js(SAVE)})?.disabled`)) === true,
    );
    await page.press("Escape");
    await page.waitForGone(TITLE_INPUT, 3_000);
    check(
      "The blank title is discarded",
      (await serverThread(ctx, first)).title === "Renamed from the sidebar",
    );

    const inactiveTab = `${TAB}[aria-selected="false"]`;
    await pressFromLocationChip(page, inactiveTab, "right");
    await chooseMenuItem(page, "Rename thread");
    await page.waitForSelector(TITLE_INPUT, 3_000);
    check(
      "Rename from an inactive tab keeps the field focused after the location chip had focus",
      await holdsFocus(page),
      await editorState(page),
    );
    await replaceTitle(page, "x".repeat(90));
    const longTitle = await titleLength(page);
    check(
      "A 90-character title stops at 72",
      JSON.stringify(longTitle) === JSON.stringify({ length: 72, maxLength: 72 }),
      longTitle,
    );
    await ctx.shot("tab-title-limit");
    await page.press("Escape");
    await page.waitForGone(TITLE_INPUT, 3_000);
    check("Escape returns focus to the tab", await focusIsOn(page, inactiveTab));

    await pressFromLocationChip(page, inactiveTab, "right");
    await chooseMenuItem(page, "Rename thread");
    await page.waitForSelector(TITLE_INPUT, 3_000);
    await afterFrames(page, 12);
    await page.press("Enter");
    await page.waitForGone(TITLE_INPUT, 3_000);
    check("Enter returns focus to the tab", await focusIsOn(page, inactiveTab));

    const activeTab = `${TAB}[aria-selected="true"]`;
    await pressFromLocationChip(page, activeTab, "right");
    await chooseMenuItem(page, "Rename thread");
    await page.waitForSelector(TITLE_INPUT, 3_000);
    const tabFocused = await holdsFocus(page);
    check(
      "The tab menu opens a field that stays focused after the location chip had focus",
      tabFocused,
      await editorState(page),
    );
    await ctx.shot("tab-renaming");
    await page.type("Renamed from the tab");
    await page.click(SAVE);
    await page.waitForGone(TITLE_INPUT, 3_000);
    check("Save returns focus to the tab", await focusIsOn(page, activeTab));
    await sidebarShows(page, second, "Renamed from the tab");
    check(
      "Save stores the tab rename and updates the sidebar",
      (await serverThread(ctx, second)).title === "Renamed from the tab",
    );

    await page.goto(ctx.url(`/threads/${second}`));
    await page.waitForSelector(COMPOSER, 30_000);
    await page.waitForSelector(rowOf(first), 10_000);
    await Bun.sleep(400);
    const reloaded = {
      first: await sidebarTitle(page, first),
      second: await sidebarTitle(page, second),
      tabs: await tabTitles(page),
    };
    check(
      "Both titles survive a reload in the sidebar and the tabs",
      reloaded.first === "Renamed from the sidebar" &&
        reloaded.second === "Renamed from the tab" &&
        JSON.stringify(reloaded.tabs).includes("Renamed from the sidebar") &&
        JSON.stringify(reloaded.tabs).includes("Renamed from the tab"),
      reloaded,
    );
    await ctx.shot("after-reload");
  },
};

export const RENAME_SCENARIOS: ReadonlyArray<Scenario> = [renameThreads];
