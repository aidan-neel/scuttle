import type { Page } from "./cdpDriver.ts";
import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import { asArray, asRecord, asString, getArray, getNumber, optString, records } from "./json.ts";
import { js, type Scenario, type ScenarioContext, waitForStill } from "./scenarioKit.ts";
import { STUB_PR_LIST } from "./scenariosPrWatch.ts";

const ACTIVE = "document.activeElement?.outerHTML.slice(0, 160)";
const SEARCH_INPUT = 'input[aria-label="Search agents, threads, messages, and projects"]';
const NAV_LINKS = 'nav[aria-label="Pages"] a';
const LOGO_LINK = "aside a[data-sidebar-logo]";

const focusSettlesOn = (page: Page, expression: string, timeoutMs = 3_000) =>
  page.waitFor(expression, timeoutMs).then(
    () => true,
    () => false,
  );

const activeMatches = (selector: string) =>
  `document.activeElement?.matches(${js(selector)}) === true`;

const checkTabbable = async (
  page: Page,
  check: ScenarioContext["check"],
  label: string,
  selector: string,
  expected: number,
) => {
  const counts = asRecord(
    await page.eval(`(() => {
      const items = [...document.querySelectorAll(${js(selector)})];
      return { count: items.length, tabbable: items.filter((el) => el.getAttribute("tabindex") === "0").length };
    })()`),
    "tab order",
  );
  check(
    label,
    getNumber(counts, "count") === expected && getNumber(counts, "tabbable") === expected,
    counts,
  );
};

const idsOf = async (page: Page, attribute: string) =>
  asArray(
    await page.eval(
      `[...document.querySelectorAll("[${attribute}]")].map((el) => el.getAttribute(${js(attribute)}))`,
    ),
    attribute,
  ).map((id) => asString(id, attribute));

const chooseMenuItem = async (page: Page, label: string) => {
  const item = `[...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === ${js(label)})`;
  await page.waitFor(`${item} !== undefined`, 5_000);
  await waitForStill(page, '[role="menu"]');
  await page.eval(`${item}.focus()`);
  await page.waitFor(`document.activeElement === ${item}`, 5_000);
  await page.press("Enter");
};

const keepOnlyThreads = async ({ h }: ScenarioContext, keep: ReadonlyArray<string>) => {
  const workspace = asRecord(await h.apiOk("GET", "/api/workspace"), "workspace");
  for (const thread of records(getArray(workspace, "threads", "workspace"), "threads")) {
    const id = asString(thread["id"], "thread id");
    const settled = optString(thread, "settledAt") !== undefined;
    if (keep.includes(id) === settled) {
      await h.apiOk("POST", `/api/threads/${id}/settle`, { settled: !keep.includes(id) });
    }
  }
};

const footerLinks = async ({ page, check }: ScenarioContext) => {
  await checkTabbable(page, check, "The page icons are tabbable", NAV_LINKS, 5);
  check(
    "The account and page icons share one row",
    (await page.eval(`(() => {
      const footer = document.querySelector("[data-sidebar-footer]");
      const pages = footer?.querySelector('nav[aria-label="Pages"]');
      return !!pages && footer.scrollWidth <= footer.clientWidth &&
        Math.abs(pages.getBoundingClientRect().y - footer.querySelector("button").getBoundingClientRect().y) < 5;
    })()`)) === true,
  );
  await checkTabbable(page, check, "The Scuttle logo link is tabbable", LOGO_LINK, 1);
};

const settleFromMenu = async ({ page, check }: ScenarioContext) => {
  const [, middle = "", last = ""] = await idsOf(page, "data-thread-row");
  await page.focus(`[data-thread-row=${js(middle)}]`);
  await page.press("F10", ["Shift"]);
  await chooseMenuItem(page, "Settle");
  check(
    "Settle from a row's options menu moves focus to the next thread row",
    await focusSettlesOn(page, activeMatches(`[data-thread-row=${js(last)}]`)),
    await page.eval(ACTIVE),
  );
  await page.waitForGone(`[data-thread-row=${js(middle)}]`, 5_000);
  check(
    "Focus stays on the next row after the options menu closes",
    await focusSettlesOn(page, activeMatches(`[data-thread-row=${js(last)}]`), 500),
    await page.eval(ACTIVE),
  );
};

const SETTLED_TOGGLE = `document.querySelector('section[aria-label="Settled"] button[aria-expanded]')`;

const unsettleFromKeyboard = async ({ page, check }: ScenarioContext) => {
  const toggleTabIndex = await page.eval(`${SETTLED_TOGGLE}?.getAttribute("tabindex")`);
  check("The Settled toggle is tabbable", toggleTabIndex === "0", toggleTabIndex);
  await page.eval(`${SETTLED_TOGGLE}.focus()`);
  await page.press("Enter");
  await page.waitFor(`document.querySelectorAll("[data-settled-row]").length >= 2`, 5_000);
  const settled = await idsOf(page, "data-settled-row");
  await checkTabbable(
    page,
    check,
    "Every settled row is tabbable",
    "[data-settled-row]",
    settled.length,
  );

  const [first = "", second = ""] = settled;
  await page.focus(`li[data-thread-id=${js(first)}] button[aria-label^="Reopen "]`);
  await page.press("Enter");
  check(
    "Reopen from the keyboard moves focus to the next settled row",
    await focusSettlesOn(page, activeMatches(`[data-settled-row=${js(second)}]`)),
    await page.eval(ACTIVE),
  );
};

const settledThreadIds = async ({ h }: ScenarioContext) => {
  const workspace = asRecord(await h.apiOk("GET", "/api/workspace"), "workspace");

  return records(getArray(workspace, "threads", "workspace"), "threads")
    .filter((thread) => optString(thread, "settledAt") !== undefined)
    .map((thread) => asString(thread["id"], "thread id"));
};

// The Settled list is windowed, so the other settled threads come from the API, not the page.
const unsettleLastFromKeyboard = async (ctx: ScenarioContext) => {
  const { h, page, check } = ctx;
  const [last = ""] = await idsOf(page, "data-settled-row");
  for (const id of await settledThreadIds(ctx)) {
    if (id !== last) await h.apiOk("POST", `/api/threads/${id}/settle`, { settled: false });
  }
  await page.waitFor(`document.querySelectorAll("[data-settled-row]").length === 1`, 10_000);
  await page.focus(`li[data-thread-id=${js(last)}] button[aria-label^="Reopen "]`);
  await page.press("Enter");
  check(
    "Unsettling the only settled thread moves focus to its restored thread row",
    await focusSettlesOn(page, activeMatches(`[data-thread-row=${js(last)}]`)),
    await page.eval(ACTIVE),
  );
};

const searchPage = async ({ page, check }: ScenarioContext, query: string, path: string) => {
  await page.shortcut("k");
  await page.waitFor(`document.activeElement?.matches(${js(SEARCH_INPUT)}) === true`, 5_000);
  await page.selectAll();
  await page.type(query);
  const first = `document.querySelector('[role="option"]')`;
  await page.waitFor(`${first}?.getAttribute("aria-selected") === "true"`, 5_000);
  const label = await page.eval(`${first}.innerText`);
  await page.press("Enter");
  check(
    `⌘K "${query}" opens ${path} from its top result`,
    await focusSettlesOn(page, `location.pathname.startsWith(${js(path)})`, 5_000),
    { label, path: await page.eval("location.pathname") },
  );
};

const openBot = async ({ page, url }: ScenarioContext, agentId: string) => {
  await page.goto(url(`/bots/${agentId}`));
  const composer = `#composer-agent-${agentId}`;
  await page.waitForSelector(composer, 20_000);
  await page.focus(composer);
  await page.waitFor(activeMatches(composer), 5_000);
};

const filterFromBotMenu = async (ctx: ScenarioContext, agentId: string) => {
  const { page, check } = ctx;
  await openBot(ctx, agentId);
  const options = 'header button[aria-label="Keys Bot options"]';
  await page.waitForSelector(options, 20_000);
  await page.focus(options);
  await page.press("Enter");
  await chooseMenuItem(page, "Show only this project");
  await page.focus(options);
  await page.press("Enter");
  const cleared = `[...document.querySelectorAll('[role="menuitem"]')].some((el) => el.textContent === "Show all projects")`;
  check(
    "Show only this project from the bot's options menu turns the project filter on",
    await focusSettlesOn(page, cleared),
    await page.eval(
      `[...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent)`,
    ),
  );
  await chooseMenuItem(page, "Show all projects");
};

const sidebarKeyboard: Scenario = {
  id: 72,
  name: "Sidebar keyboard: footer, Settled list, menu Settle, Reopen focus, ⌘K pages, bot project filter",
  run: async (ctx) => {
    const { h, fx, page } = ctx;
    const ids: Array<string> = [];
    for (const name of ["Keys one", "Keys two", "Keys three", "Keys four"]) {
      const id = await createThread(h, fx, name);
      await waitForIdle(h, id);
      ids.push(id);
    }
    const { agentId } = await createAgent(h, fx, "Keys Bot");
    const [one = "", two = ""] = ids;
    await keepOnlyThreads(ctx, ids.slice(2));
    await h.apiOk("POST", `/api/threads/${two}/settle`, { settled: true });
    await h.apiOk("POST", `/api/threads/${one}/settle`, { settled: true });
    await page.addInitScript(STUB_PR_LIST);
    await openBot(ctx, agentId);
    await page.waitFor(`document.querySelectorAll("[data-thread-row]").length === 2`, 20_000);

    await footerLinks(ctx);
    await unsettleFromKeyboard(ctx);
    await page.waitFor(`document.querySelectorAll("[data-thread-row]").length === 3`, 5_000);
    await settleFromMenu(ctx);
    await ctx.shot("menu-settle-focus");
    await unsettleLastFromKeyboard(ctx);
    await searchPage(ctx, "issues", "/issues");
    await searchPage(ctx, "settings", "/settings");
    await filterFromBotMenu(ctx, agentId);
  },
};

export const SIDEBAR_KEYBOARD_SCENARIOS: ReadonlyArray<Scenario> = [sidebarKeyboard];
