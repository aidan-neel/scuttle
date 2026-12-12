import type { Page } from "./cdpDriver.ts";
import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import { asRecord, getString } from "./json.ts";
import {
  COMPOSER,
  composerText,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  succeeds,
  typeInComposer,
} from "./scenarioKit.ts";

const COG = 'a[aria-label="Settings"]';
const BACK = "[data-e2e-back]";

const location = async (page: Page) =>
  String(await page.eval("window.location.pathname + window.location.search + location.hash"));

const settled = async (page: Page, path: string) => {
  await page.waitFor(`window.location.pathname === ${js(path)}`, 10_000);
  await Bun.sleep(600);
};

const open = async (ctx: ScenarioContext, path: string) => {
  await ctx.page.goto(ctx.url(path));
  await ctx.page.waitForSelector("main h1, [data-composer-input]", 30_000);
  await Bun.sleep(800);
};

const openSettingsByCog = async (page: Page) => {
  await page.waitForSelector(COG);
  await page.click(COG);
  await settled(page, "/settings/general");
};

const openSettingsByShortcut = async (page: Page) => {
  await page.press(",", ["Control"]);
  await settled(page, "/settings/general");
};

const openSection = async (page: Page, section: string) => {
  const link = `a[href=${js(`/settings/${section}`)}]`;
  await page.eval(`(() => {
    document.querySelectorAll("[data-e2e-section]").forEach((el) => el.removeAttribute("data-e2e-section"));
    [...document.querySelectorAll(${js(link)})]
      .find((el) => el.checkVisibility())?.setAttribute("data-e2e-section", "1");
  })()`);
  await page.waitForSelector("[data-e2e-section]");
  await page.click("[data-e2e-section]");
  await settled(page, `/settings/${section}`);
};

const composerFocused = (page: Page) =>
  succeeds(page.waitFor(`document.activeElement?.closest(${js(COMPOSER)}) != null`, 3_000));

const pressBack = async (page: Page) => {
  await page.waitFor(`(() => {
    const back = [...document.querySelectorAll("a, button:not([aria-label])")]
      .find((el) => el.textContent.trim() === "Settings" && el.checkVisibility());
    back?.setAttribute("data-e2e-back", "1");
    return back !== undefined;
  })()`);
  await page.click(BACK);
  await page.waitFor(`!window.location.pathname.startsWith("/settings")`, 10_000);
  await Bun.sleep(600);
  return location(page);
};

const settingsReturn: Scenario = {
  id: 51,
  name: "Settings back returns to the previous page",
  run: async (ctx) => {
    const { h, fx, page, check, shot } = ctx;
    const threadId = await createThread(h, fx, "Settings return thread");
    const doomedId = await createThread(h, fx, "Settings return deleted thread");
    await Promise.all([waitForIdle(h, threadId), waitForIdle(h, doomedId)]);
    const { agentId } = await createAgent(h, fx, "Settings Return Agent");
    const issue = asRecord(
      await h.apiOk("POST", `/api/agents/${agentId}/issues`, { title: "Return to this issue" }),
      "issue",
    );
    const threadPath = `/threads/${threadId}`;

    await open(ctx, "/settings/appearance");
    await page.eval("sessionStorage.clear()");
    await open(ctx, "/settings/appearance");
    check("A direct open falls back to home", (await pressBack(page)) === "/");

    await openThread(ctx, threadId);
    await typeInComposer(page, "unsent settings draft");
    await openSettingsByCog(page);
    for (const section of ["appearance", "shortcuts", "git"]) await openSection(page, section);
    await shot("sections");
    check("Back returns to the thread", (await pressBack(page)) === threadPath);
    await page.waitForSelector(COMPOSER);
    check(
      "The unsent draft is still there",
      (await composerText(page)) === "unsent settings draft",
    );

    await page.eval("history.back()");
    await settled(page, "/settings/git");
    await page.eval("history.back()");
    await settled(page, "/settings/shortcuts");
    for (const section of ["appearance", "general"]) {
      await page.eval("history.back()");
      await settled(page, `/settings/${section}`);
    }
    await page.eval("history.back()");
    await settled(page, threadPath);
    check("Browser back walks out of settings", (await location(page)) === threadPath);

    await open(ctx, `/bots/${agentId}`);
    await openSettingsByShortcut(page);
    await openSection(page, "voice");
    await page.press("Escape");
    await page.waitFor(`!window.location.pathname.startsWith("/settings")`, 10_000);
    check(
      "Escape leaves settings for the page open before",
      (await location(page)) === `/bots/${agentId}`,
    );
    check("Escape puts focus in the bot's composer", await composerFocused(page));
    await openSettingsByShortcut(page);
    await openSection(page, "voice");
    await open(ctx, "/settings/voice");
    check("Back survives a reload", (await pressBack(page)) === `/bots/${agentId}`);

    const issuePath = `/issues?issue=${getString(issue, "key", "issue")}#activity`;
    await open(ctx, issuePath);
    await openSettingsByCog(page);
    await openSection(page, "usage");
    const refreshLimits = 'button[aria-label="Refresh plan limits"]';
    check(
      "Usage excludes plan limits",
      (await page.eval(`!document.querySelector(${js(refreshLimits)})`)) === true,
    );
    await openSection(page, "limits");
    await page.waitForSelector(refreshLimits);
    check(
      "Limits settles on a report without an error",
      await succeeds(
        page.waitFor(
          `document.querySelector(${js(refreshLimits)})?.getAttribute("aria-busy") === "false" && !document.querySelector('main [role="alert"]')`,
          15_000,
        ),
      ),
    );
    check("Back keeps the issue search and hash", (await pressBack(page)) === issuePath);

    await open(ctx, "/");
    await openSettingsByShortcut(page);
    await page.press(",", ["Control"]);
    await settled(page, "/");
    check("The shortcut toggles back to home", (await location(page)) === "/");

    await openThread(ctx, threadId);
    await openSettingsByCog(page);
    await page.click('button[aria-label="Close settings"]');
    await settled(page, threadPath);
    check("Close settings returns to the thread", (await location(page)) === threadPath);
    check("Close settings puts focus in the thread's composer", await composerFocused(page));

    await page.resize(390, 800);
    await openThread(ctx, threadId);
    await openSettingsByShortcut(page);
    await openSection(page, "appearance");
    await shot("narrow");
    check("Narrow back returns to the thread", (await pressBack(page)) === threadPath);
    await open(ctx, issuePath);
    await openSettingsByShortcut(page);
    await open(ctx, "/settings/general");
    check("Narrow back survives a reload", (await pressBack(page)) === issuePath);

    await page.resize(1440, 900);
    await openThread(ctx, doomedId);
    await openSettingsByCog(page);
    await h.apiOk("DELETE", `/api/threads/${doomedId}`);
    await Bun.sleep(800);
    check("A deleted thread falls back to home", (await pressBack(page)) === "/");
  },
};

export const SETTINGS_RETURN_SCENARIOS: ReadonlyArray<Scenario> = [settingsReturn];
