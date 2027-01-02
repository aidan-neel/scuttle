import type { Page } from "./cdpDriver.ts";
import { createThread, waitForIdle, waitForRunning } from "./fixtures.ts";
import {
  bodyIncludes,
  COMPOSER,
  composerText,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
} from "./scenarioKit.ts";
import {
  bringMachineOnline,
  linkMachine,
  openSettings,
  setTheme,
  signUp,
} from "./scenariosConnectAccount.ts";
import { giveFolder } from "./scenariosMoveMachine.ts";

const PILL = 'button[aria-label^="Environment: "]';
const MENU = '[role="menu"][aria-label="Environment"]';
const THEMES = ["obsidian", "daylight"] as const;

const composerFocused = (page: Page) =>
  page.waitFor(`document.activeElement?.matches(${js(COMPOSER)}) === true`, 5_000).then(
    () => true,
    () => false,
  );

const openPill = async (page: Page) => {
  await page.waitForSelector(PILL, 20_000);
  await page.click(PILL);
  await page.waitFor(
    `document.querySelector(${js(MENU)})?.textContent?.includes("build-box") === true`,
    5_000,
  );
  await Bun.sleep(300);
};

const closeAndCheckFocus = async (ctx: ScenarioContext, where: string) => {
  const { page, check } = ctx;
  await page.press("Escape");
  await page.waitForGone(MENU, 5_000);
  check(
    `${where}: Escape on the environment menu returns focus to the pill`,
    await page.waitFor(`document.activeElement?.matches(${js(PILL)}) === true`, 5_000).then(
      () => true,
      () => false,
    ),
  );

  await openPill(page);
  const local = await page.pick(`${MENU} [role="menuitemradio"]`, { text: "This machine" });
  if (local === null) throw new Error("The environment menu has no This machine row.");
  await page.click(local);
  await page.waitForGone(MENU, 5_000);
  check(
    `${where}: a mouse pick in the environment menu returns focus to the composer`,
    await composerFocused(page),
  );
};

const checkArrowOrder = async ({ page, check }: ScenarioContext, where: string) => {
  const seen: unknown[] = [];
  await page.press("Home");
  for (let row = 0; row < 3; row++) {
    if (row > 0) await page.press("ArrowDown");
    await Bun.sleep(50);
    seen.push(await page.eval("document.activeElement?.textContent"));
  }
  check(
    `${where}: arrow keys walk This machine, build-box, then Link another machine…`,
    ["This machine", "build-box", "Link another machine…"].every((name, row) =>
      String(seen[row]).includes(name),
    ),
    seen.join(" > "),
  );
};

const shootPill = async (ctx: ScenarioContext, theme: string, where: string, path: string) => {
  const { page, check } = ctx;
  if (path === "/") {
    await page.goto(ctx.url("/"));
    await page.waitForSelector(COMPOSER, 20_000);
    await page.click('button[aria-label="New thread"]');
    await page.waitFor('location.pathname === "/"');
  } else {
    await openThread(ctx, path.slice("/threads/".length));
  }
  check(
    `[${theme}] ${where}: the composer takes focus when the view opens`,
    await composerFocused(page),
  );
  await page.waitForSelector(PILL, 20_000);
  check(
    `[${theme}] ${where}: the tray names This machine`,
    (await page.eval(`document.querySelector(${js(PILL)})?.getAttribute("aria-label")`)) ===
      "Environment: This machine",
  );
  await openPill(page);
  check(
    `[${theme}] ${where}: the menu offers Link another machine…`,
    (await page.eval(
      `document.querySelector(${js(MENU)})?.textContent?.includes("Link another machine…")`,
    )) === true,
  );
  check(
    `[${theme}] ${where}: This machine and build-box share one list with no header or separator`,
    (await page.eval(`(() => {
      const list = document.querySelector(${js(`${MENU} [role="group"][aria-label="Machines"]`)});
      return list?.querySelectorAll('[role="menuitemradio"]').length === 2
        && list.querySelector('[role="separator"]') === null
        && !document.querySelector(${js(MENU)}).textContent.includes("Linked machines");
    })()`)) === true,
  );
  await ctx.shot(`${theme}-${where}-environment`);
  await checkArrowOrder(ctx, `[${theme}] ${where}`);
  await closeAndCheckFocus(ctx, `[${theme}] ${where}`);
};

const typeToFocus = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.eval(`document.activeElement?.blur()`);
  await page.press("h");
  await page.press("i");
  check(
    "Typing with nothing focused lands every key in the composer",
    (await composerText(page)) === "hi",
    await composerText(page),
  );
};

const moveFromTray = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await openPill(page);
  const item = await page.pick(`${MENU} [role="menuitemradio"]`, { text: "build-box" });
  if (item === null) throw new Error("The environment menu has no build-box row.");
  await page.click(item);
  await bodyIncludes(page, "Move to build-box", 5_000);
  await Bun.sleep(400);
  check(
    "Picking build-box in the tray opens the move with build-box chosen",
    (await page.eval(
      `document.querySelector('[role="radio"][aria-checked="true"]')?.textContent?.includes("build-box")`,
    )) === true,
  );
  await ctx.shot("obsidian-thread-move-dialog");
  await page.press("Escape");
  await page.waitForGone('[role="dialog"]', 5_000);
};

const pillLabelIs = (page: Page, label: string) =>
  page
    .waitFor(
      `document.querySelector(${js(PILL)})?.getAttribute("aria-label") === ${js(label)}`,
      20_000,
    )
    .then(
      () => true,
      () => false,
    );

const pickInPill = async (page: Page, name: string) => {
  await openPill(page);
  const item = await page.pick(`${MENU} [role="menuitemradio"]`, { text: name });
  if (item === null) throw new Error(`The environment menu has no ${name} row.`);
  await page.click(item);
  await page.waitForGone(MENU, 5_000);
};

const queueDuringTurn = async (ctx: ScenarioContext) => {
  const { h, fx, page, check } = ctx;
  const threadId = await createThread(h, fx, "Busy environment thread [slow:28]");
  await waitForRunning(h, threadId);
  await openThread(ctx, threadId);
  await page.waitForSelector(PILL, 20_000);
  check(
    "A running turn leaves the environment pill enabled",
    (await page.eval(`document.querySelector(${js(PILL)})?.disabled`)) === false,
  );

  await pickInPill(page, "build-box");
  await bodyIncludes(page, "Move after this turn", 5_000);
  await giveFolder(page);
  const confirmQueue = await page.pick('[role="dialog"] button', {
    text: "Move after this turn",
    exact: true,
  });
  check(
    "Picking a machine mid-turn opens the move dialog with Move after this turn",
    confirmQueue !== null,
  );
  if (confirmQueue !== null) {
    await page.click(confirmQueue);
    await page.waitForGone('[role="dialog"]', 5_000);
  }
  check(
    "Confirming Move after this turn queues build-box behind the turn",
    await pillLabelIs(page, "Environment: build-box, after this turn"),
  );
  await Bun.sleep(300);
  await ctx.shot("obsidian-thread-environment-queued");
  await openPill(page);
  check(
    "The menu says when the queued move happens",
    (await page.eval(
      `document.querySelector(${js(MENU)})?.textContent?.includes("Moves to build-box when this turn ends.")`,
    )) === true,
  );
  await ctx.shot("obsidian-thread-environment-queued-menu");
  await page.press("Escape");
  await page.waitForGone(MENU, 5_000);

  await pickInPill(page, "This machine");
  check(
    "Picking This machine again cancels the queued move",
    await pillLabelIs(page, "Environment: This machine"),
  );

  await pickInPill(page, "build-box");
  await bodyIncludes(page, "Move after this turn", 5_000);
  await giveFolder(page);
  const reconfirm = await page.pick('[role="dialog"] button', {
    text: "Move after this turn",
    exact: true,
  });
  if (reconfirm === null) throw new Error("Missing Move after this turn button.");
  await page.click(reconfirm);
  await page.waitForGone('[role="dialog"]', 5_000);
  await pillLabelIs(page, "Environment: build-box, after this turn");
  await waitForIdle(h, threadId, 50_000);
  // The machine here is a stub without the conversation, so the page can only start to connect.
  const followed = await page
    .waitFor(
      `["Moved to build-box", "Connecting to build-box"].some((text) => document.body.textContent.includes(text))`,
      20_000,
    )
    .then(
      () => true,
      () => false,
    );
  check("The queued move applies once the turn ends, and the page follows", followed);
  await Bun.sleep(300);
  await ctx.shot("obsidian-thread-environment-switched");
};

const environmentPicker: Scenario = {
  id: 94,
  name: "Environment pill in the Home and thread composer trays, with composer focus",
  run: async (ctx) => {
    const { h, fx, page } = ctx;
    await page.resize(1440, 960);
    const threadId = await createThread(h, fx, "Environment thread");
    await waitForIdle(h, threadId);
    await h.apiOk("POST", "/api/cloud/signout", {});
    await signUp(ctx, "environment-picker@example.com");
    await openSettings(ctx, "environments", "Machines");
    const { pollSecret } = await linkMachine(ctx);
    await bringMachineOnline(ctx, pollSecret);

    for (const theme of THEMES) {
      await setTheme(ctx, theme);
      await shootPill(ctx, theme, "home", "/");
      await shootPill(ctx, theme, "thread", `/threads/${threadId}`);
    }

    await setTheme(ctx, "obsidian");
    await openThread(ctx, threadId);
    await typeToFocus(ctx);
    await moveFromTray(ctx);
    await queueDuringTurn(ctx);
    // Unlinks build-box, which nothing answers for, so later scenarios don't fail on polling it.
    await h.apiOk("POST", "/api/cloud/signout", {});
  },
};

export const ENVIRONMENT_PICKER_SCENARIOS: ReadonlyArray<Scenario> = [environmentPicker];
