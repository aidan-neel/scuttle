import type { Page } from "./cdpDriver.ts";
import { createThread, waitForIdle } from "./fixtures.ts";
import { asArray, asRecord, asString, getArray, getNumber, optString, records } from "./json.ts";
import { bodyIncludes, js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const ACTIVE = "document.activeElement?.outerHTML.slice(0, 160)";
const COLLAPSE = '[data-sidebar-toggle="collapse"]';
const EXPAND = '[data-sidebar-toggle="expand"]';
const NEW_BOT = 'button[aria-label="New Captain"]';
const SIDEBAR_NEW_THREAD = 'aside [data-sidebar-actions] button[aria-label="New thread"]';
const BOT_NAME = 'input[aria-label="Agent name"]';
const SETTINGS_LINKS = 'nav[aria-label="Settings"] a';
const PROVIDER_ROWS = "button[aria-pressed]:has(> .sr-only)";
const SKILL_ROWS = '[role="group"][aria-label="Skills"] button[data-roving-item]';
const DICTATION_RECORDER = "[data-shortcut-recorder] button[aria-pressed]";
const VOICE_LINK = 'section:has([data-shortcut-recorder]) a[href="/settings/voice"]';

const focusSettlesOn = (page: Page, expression: string, timeoutMs = 3_000) =>
  page.waitFor(expression, timeoutMs).then(
    () => true,
    () => false,
  );

const activeMatches = (selector: string) =>
  `document.activeElement?.matches(${js(selector)}) === true`;

const checkTabOrder = async (
  page: Page,
  check: ScenarioContext["check"],
  label: string,
  selector: string,
) => {
  const counts = asRecord(
    await page.eval(`(() => {
      const items = [...document.querySelectorAll(${js(selector)})];
      return { count: items.length, tabbable: items.filter((el) => el.tabIndex === 0 && el.getAttribute("tabindex") === "0").length };
    })()`),
    "tab order",
  );
  const count = getNumber(counts, "count");
  check(label, count > 0 && getNumber(counts, "tabbable") === count, counts);
};

const skillsRoving = async (page: Page, check: ScenarioContext["check"]) => {
  const tabbable = await page.eval(
    `[...document.querySelectorAll(${js(SKILL_ROWS)})].filter((el) => el.tabIndex === 0).length`,
  );
  check("The Skills list is one Tab stop", tabbable === 1, tabbable);

  await page.focus(`${SKILL_ROWS}[tabindex="0"]`);
  await page.press("ArrowDown");
  const moved = await focusSettlesOn(
    page,
    `document.activeElement === document.querySelectorAll(${js(SKILL_ROWS)})[1] && document.activeElement.tabIndex === 0`,
  );
  check("ArrowDown moves focus and the Tab stop to the next Skills row", moved, ACTIVE);
};

const threadRows = async (page: Page) =>
  asArray(
    await page.eval(
      `[...document.querySelectorAll("[data-thread-row]")].map((el) => el.dataset.threadRow)`,
    ),
    "thread rows",
  ).map((id) => asString(id, "thread row id"));

const settleFromKeyboard = async (page: Page, threadId: string) => {
  await page.focus(`li[data-thread-id=${js(threadId)}] button[aria-label^="Settle "]`);
  await page.press("Enter");
  await page.waitFor(`!document.querySelector(${js(`[data-thread-row=${js(threadId)}]`)})`, 3_000);
};

// Earlier scenarios leave open threads behind, so settle those first and keep only these three rows.
const settleOtherThreads = async ({ h }: ScenarioContext, keep: ReadonlyArray<string>) => {
  const workspace = asRecord(await h.apiOk("GET", "/api/workspace"), "workspace");
  const open = records(getArray(workspace, "threads", "workspace"), "threads").filter(
    (thread) => optString(thread, "settledAt") === undefined,
  );
  for (const thread of open) {
    const id = asString(thread["id"], "thread id");
    if (!keep.includes(id)) await h.apiOk("POST", `/api/threads/${id}/settle`, { settled: true });
  }
};

const settleThreads = async (ctx: ScenarioContext) => {
  const { h, fx, page, check, url } = ctx;
  const ids: Array<string> = [];
  for (const name of ["Focus alpha", "Focus beta", "Focus gamma"]) {
    const id = await createThread(h, fx, name);
    await waitForIdle(h, id);
    ids.push(id);
  }
  await settleOtherThreads(ctx, ids);
  await page.goto(url("/"));
  await page.waitFor(`document.querySelectorAll("[data-thread-row]").length === 3`, 20_000);
  await checkTabOrder(
    page,
    check,
    "Every sidebar thread row is in the Tab order",
    "[data-thread-row]",
  );

  const [first = "", middle = "", last = ""] = await threadRows(page);
  await settleFromKeyboard(page, middle);
  check(
    "Settle from the keyboard moves focus to the next thread row",
    await focusSettlesOn(page, activeMatches(`[data-thread-row=${js(last)}]`)),
    await page.eval(ACTIVE),
  );

  await settleFromKeyboard(page, last);
  check(
    "Settling the last row moves focus to the previous thread row",
    await focusSettlesOn(page, activeMatches(`[data-thread-row=${js(first)}]`)),
    await page.eval(ACTIVE),
  );

  await settleFromKeyboard(page, first);
  check(
    "Settling the only thread moves focus to the sidebar's New thread",
    await focusSettlesOn(page, activeMatches(SIDEBAR_NEW_THREAD)),
    await page.eval(ACTIVE),
  );
};

const toggleSidebar = async ({ page, check }: ScenarioContext) => {
  await page.focus(COLLAPSE);
  await page.press("Enter");
  check(
    "Collapse sidebar from the keyboard moves focus to Expand sidebar",
    await focusSettlesOn(page, activeMatches(EXPAND)),
    await page.eval(ACTIVE),
  );

  await page.press("Enter");
  check(
    "Expand sidebar from the keyboard moves focus to Collapse sidebar",
    await focusSettlesOn(page, activeMatches(COLLAPSE)),
    await page.eval(ACTIVE),
  );
};

const createBot = async ({ page, check }: ScenarioContext) => {
  await page.focus(NEW_BOT);
  await page.press("Enter");
  await page.waitForSelector(BOT_NAME, 5_000);
  await page.press("Escape");
  check(
    "Escape on New Captain returns focus to New Captain",
    await focusSettlesOn(page, activeMatches(NEW_BOT)),
    await page.eval(ACTIVE),
  );

  await page.press("Enter");
  await page.waitForSelector(BOT_NAME, 5_000);
  await page.focus(BOT_NAME);
  await page.type("Focus Bot");
  await page.press("Enter");
  check(
    "Create an agent moves focus to the new bot's composer",
    await focusSettlesOn(
      page,
      `location.pathname.startsWith("/bots/") && document.activeElement?.closest('[id^="composer-agent-"]') != null`,
      10_000,
    ),
    await page.eval(ACTIVE),
  );
  await checkTabOrder(page, check, "Every sidebar bot row is in the Tab order", "[data-agent-row]");
};

const settingsLinks = async ({ page, check, url }: ScenarioContext) => {
  await page.goto(url("/settings/general"));
  await bodyIncludes(page, "Environment", 20_000);
  await checkTabOrder(
    page,
    check,
    "Every Settings section link is in the Tab order",
    SETTINGS_LINKS,
  );
};

const settingsControls = async ({ h, page, check, url }: ScenarioContext) => {
  await page.goto(url("/settings/providers"));
  await bodyIncludes(page, "Add account", 20_000);
  await page.waitFor(`document.querySelector(${js(PROVIDER_ROWS)}) !== null`, 20_000);
  await checkTabOrder(page, check, "Every Providers row is in the Tab order", PROVIDER_ROWS);

  // Scuttle's own skills are listed only while skills are on.
  await h.apiOk("PATCH", "/api/skill-settings", { enabled: true });
  try {
    await page.goto(url("/settings/skills"));
    await page.waitFor(`document.querySelector(${js(SKILL_ROWS)}) !== null`, 20_000);
    await skillsRoving(page, check);
  } finally {
    await h.apiOk("PATCH", "/api/skill-settings", { enabled: false });
  }

  await page.goto(url("/settings/shortcuts"));
  await page.waitFor(`document.querySelector(${js(DICTATION_RECORDER)}) !== null`, 20_000);
  await checkTabOrder(
    page,
    check,
    "The Dictation recorder is in the Tab order",
    DICTATION_RECORDER,
  );
  await checkTabOrder(page, check, "The Voice settings link is in the Tab order", VOICE_LINK);
};

const keyboardFocus: Scenario = {
  id: 70,
  name: "Keyboard focus: sidebar rows, Settings links and Settings controls tabbable, focus kept after toggles, settle and Create an agent",
  run: async (ctx) => {
    await settleThreads(ctx);
    await toggleSidebar(ctx);
    await createBot(ctx);
    await ctx.shot("bot-composer-focused");
    await settingsLinks(ctx);
    await settingsControls(ctx);
  },
};

export const KEYBOARD_FOCUS_SCENARIOS: ReadonlyArray<Scenario> = [keyboardFocus];
