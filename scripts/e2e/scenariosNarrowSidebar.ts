import type { Page } from "./cdpDriver.ts";
import { createThread, waitForIdle } from "./fixtures.ts";
import { asBoolean, asRecord, getNumber, getString } from "./json.ts";
import { COMPOSER, js, openThread, type Scenario } from "./scenarioKit.ts";

const DRAWER = '[role="dialog"][aria-label="Sidebar"]';

const OPEN_TOGGLE = 'button[aria-label="Open sidebar"]';

const TITLE_INPUT = 'input[aria-label="Thread title"]';

const BOT_NAME = 'input[aria-label="Scuttlehead name"]';

const SEARCH = 'input[placeholder^="Search threads"]';

const TOOLTIP = "[data-tooltip-popup]";

const inDrawer = (selector: string) => `${DRAWER} ${selector}`;

const NO_RAIL = -1;

const drawerState = async (page: Page) => {
  const raw = asRecord(
    await page.eval(`(() => {
    const drawer = document.querySelector(${js(DRAWER)});
    const active = document.activeElement;
    return {
      open: drawer !== null,
      path: location.pathname,
      focusInDrawer: drawer?.contains(active) ?? false,
      focus: active?.getAttribute("aria-label") ?? active?.tagName ?? "",
      railWidth: document.querySelector("aside")?.getBoundingClientRect().width ?? ${NO_RAIL},
    };
  })()`),
    "drawer state",
  );
  return {
    open: asBoolean(raw["open"], "drawer open"),
    path: getString(raw, "path"),
    focusInDrawer: asBoolean(raw["focusInDrawer"], "focus in drawer"),
    focus: getString(raw, "focus"),
    railWidth: getNumber(raw, "railWidth"),
  };
};

const waitFor = (page: Page, condition: string) =>
  page
    .waitFor(condition, 3_000)
    .then(() => true)
    .catch(() => false);

const drawerClosed = (page: Page) =>
  waitFor(
    page,
    `!document.querySelector(${js(DRAWER)}) && !!document.querySelector("[data-sidebar-drawer][hidden]")`,
  );

const openDrawer = async (page: Page) => {
  await page.click(OPEN_TOGGLE);
  const opened = await waitFor(page, `!!document.querySelector(${js(`${DRAWER}[data-open]`)})`);
  await Bun.sleep(300);
  return opened;
};

const narrowSidebarDrawer: Scenario = {
  id: 64,
  name: "Below md the sidebar opens as a drawer from the header, Ctrl+B and closes on Escape, scrim and navigation",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const first = await createThread(h, fx, "Narrow drawer first thread");
    const second = await createThread(h, fx, "Narrow drawer second thread");
    await Promise.all([waitForIdle(h, first), waitForIdle(h, second)]);

    await page.resize(1280, 800);
    await openThread(ctx, first);
    const wide = await drawerState(page);
    await page.press("b", ["Control"]);
    await Bun.sleep(500);
    const collapsed = await drawerState(page);
    await page.press("b", ["Control"]);
    await Bun.sleep(500);
    const expanded = await drawerState(page);
    check(
      "At desktop width Ctrl+B still collapses and expands the rail and never opens a drawer",
      wide.railWidth > 200 &&
        collapsed.railWidth < 16 &&
        expanded.railWidth === wide.railWidth &&
        !collapsed.open &&
        !expanded.open,
      { wide, collapsed, expanded },
    );

    await page.resize(640, 800);
    await openThread(ctx, first);
    const loaded = await drawerState(page);
    check(
      "A narrow load starts with the drawer closed, no rail, and a header toggle",
      !loaded.open && loaded.railWidth === NO_RAIL && (await page.exists(OPEN_TOGGLE)),
      loaded,
    );
    await ctx.shot("narrow-closed");
    ctx.note(
      `render mode: ${String(await page.eval("document.documentElement.dataset.render ?? 'gpu'"))}`,
    );
    check(
      "The closed drawer stays mounted inside the shell, hidden, so it keeps its insets and tracks threads",
      (await page.exists('.h-dvh [data-sidebar-drawer][hidden] nav[aria-label="Workspace"]')) &&
        !(await page.exists('[role="dialog"]')),
    );
    await page.click(COMPOSER);
    check(
      "The closed drawer lets clicks reach the page",
      (await page.eval(`document.activeElement?.matches(${js(COMPOSER)})`)) === true,
    );
    await page.eval("document.activeElement?.blur()");

    check("The header toggle opens the drawer", await openDrawer(page));
    const opened = await drawerState(page);
    check(
      "The open drawer holds focus and shows the workspace nav",
      opened.focusInDrawer && (await page.exists(inDrawer('nav[aria-label="Workspace"]'))),
      opened,
    );
    await ctx.shot("narrow-drawer-open");

    await page.press("Escape");
    check("Escape closes the drawer", await drawerClosed(page));
    const afterEscape = await drawerState(page);
    check("Focus returns to the header toggle", afterEscape.focus === "Open sidebar", afterEscape);

    await page.press("b", ["Control"]);
    const ctrlOpened = await waitFor(page, `!!document.querySelector(${js(DRAWER)})`);
    await Bun.sleep(300);
    await page.press("b", ["Control"]);
    check("Ctrl+B opens and closes the drawer", ctrlOpened && (await drawerClosed(page)));

    await openDrawer(page);
    await page.mouse(600, 400);
    check("Clicking the scrim closes the drawer", await drawerClosed(page));

    await openDrawer(page);
    await page.click(inDrawer('button[aria-label="Collapse sidebar"]'));
    check("The drawer's own sidebar button closes it", await drawerClosed(page));

    await page.press("/");
    check(
      "Slash still focuses the composer while the drawer is closed",
      (await page.eval(`document.activeElement?.matches(${js(COMPOSER)})`)) === true,
    );

    await openDrawer(page);
    await page.click(inDrawer('button[aria-label^="Search"]'));
    const searchSwapped = await drawerClosed(page);
    await Bun.sleep(400);
    check(
      "Search from the drawer closes it and leaves focus in the search field",
      searchSwapped && (await page.eval(`document.activeElement?.matches(${js(SEARCH)})`)) === true,
      await drawerState(page),
    );
    await page.press("Escape");
    await waitFor(page, `!document.querySelector(${js(SEARCH)})`);

    await openDrawer(page);
    await page.click(inDrawer(`li[data-thread-id=${js(second)}] button`), "right");
    const menuOnTop = await waitFor(
      page,
      `(() => {
        const item = document.querySelector('[role="menuitem"]');
        if (!item) return false;
        const box = item.getBoundingClientRect();
        return item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      })()`,
    );
    check("A row menu opened in the drawer stacks above it", menuOnTop);
    await ctx.shot("narrow-drawer-row-menu");
    await page.press("Escape");
    await Bun.sleep(300);
    check(
      "Escape in a row menu closes only the menu",
      (await drawerState(page)).open && (await page.count('[role="menuitem"]')) === 0,
    );
    await page.press("Escape");
    await drawerClosed(page);

    await openDrawer(page);
    await page.click(inDrawer(`li[data-thread-id=${js(second)}] button`), "right");
    await page.waitFor(`!!document.querySelector('[role="menuitem"]')`, 3_000);
    const rename = await page.pick('[role="menuitem"]', { text: "Rename thread", exact: true });
    if (rename !== null) await page.click(rename);
    await page.waitForSelector(TITLE_INPUT, 3_000);
    await Bun.sleep(300);
    const field = await page.rect(TITLE_INPUT);
    const popupBefore = await page.rect(DRAWER);
    if (field !== null) {
      const y = field.y + field.height / 2;
      await page.drag({ x: field.x + field.width - 4, y }, { x: field.x + 4, y });
    }
    await Bun.sleep(300);
    check(
      "Drag-selecting in a rename dialog opened from the drawer neither moves nor dismisses the drawer",
      (await drawerState(page)).open &&
        (await page.exists(TITLE_INPUT)) &&
        JSON.stringify(await page.rect(DRAWER)) === JSON.stringify(popupBefore),
      { popupBefore, popupAfter: await page.rect(DRAWER) },
    );
    await page.press("Escape");
    await Bun.sleep(300);
    check(
      "Escape in the rename dialog cancels the rename and keeps the drawer open",
      (await drawerState(page)).open && !(await page.exists(TITLE_INPUT)),
    );
    await page.press("Escape");
    await drawerClosed(page);

    await openDrawer(page);
    await page.resize(640, 480);
    await page.click(inDrawer('button[aria-label="New Scuttlehead"]'));
    await page.waitForSelector(BOT_NAME, 3_000);
    await page.focus(BOT_NAME);
    await page.type("Half-typed bot");
    await page.press("b", ["Control"]);
    await page.press("k", ["Control"]);
    await page.press("k", ["Control"]);
    await Bun.sleep(400);
    const keptForm = await page.eval(`document.querySelector(${js(BOT_NAME)})?.value ?? null`);
    const footer = await page.rect('[role="dialog"] form footer');
    check(
      "Create a Scuttlehead and Cancel are visible at the desktop minimum height",
      footer !== null && footer.y >= 0 && footer.y + footer.height <= 480,
      footer,
    );
    await page.resize(640, 800);

    check(
      "Ctrl+B and Ctrl+K over a Create a Scuttlehead dialog opened from the drawer keep the drawer and the form",
      (await drawerState(page)).open && keptForm === "Half-typed bot",
      keptForm,
    );
    await page.moveAway();
    await page.press("Escape");
    await waitFor(page, `!document.querySelector(${js(BOT_NAME)})`);
    await Bun.sleep(300);
    const restored = await drawerState(page);
    check(
      "Escape in Create a Scuttlehead closes only the dialog and returns focus to New Scuttlehead",
      restored.open && restored.focus === "New Scuttlehead",
      restored,
    );
    check(
      "Focus returning from Create a Scuttlehead opens no tooltip",
      !(await page.exists(TOOLTIP)),
    );
    await page.press("Tab");
    await page.press("Tab", ["Shift"]);
    check(
      "Tabbing back to New Scuttlehead shows its tooltip",
      await waitFor(
        page,
        `document.querySelector(${js(TOOLTIP)})?.textContent === "New Scuttlehead"`,
      ),
      await drawerState(page),
    );
    await page.press("Escape");
    check(
      "One Escape closes the drawer while a tabbed control's tooltip shows",
      await drawerClosed(page),
    );

    await openDrawer(page);
    await page.click(inDrawer(`li[data-thread-id=${js(second)}] button`));
    const picked = await drawerClosed(page);
    check(
      "Picking a thread navigates and closes the drawer",
      picked && (await drawerState(page)).path === `/threads/${second}`,
      await drawerState(page),
    );

    await openDrawer(page);
    await page.click(inDrawer(`li[data-thread-id=${js(second)}] button`));
    check("Picking the thread already open still closes the drawer", await drawerClosed(page));

    await openDrawer(page);
    await page.click(inDrawer('button[aria-label="New thread"]'));
    const newThreadClosed = await drawerClosed(page);
    await Bun.sleep(400);
    const composerFocused = await page.eval(`document.activeElement?.matches(${js(COMPOSER)})`);
    check(
      "New thread closes the drawer and leaves the composer focused",
      newThreadClosed && composerFocused === true,
      await drawerState(page),
    );

    await openDrawer(page);
    await page.click(inDrawer('a[aria-label="Settings"]'));
    const settingsClosed = await drawerClosed(page);
    check(
      "Opening settings from the drawer closes it",
      settingsClosed && (await drawerState(page)).path.startsWith("/settings"),
      await drawerState(page),
    );

    await openThread(ctx, first);
    await openDrawer(page);
    await page.resize(1280, 800);
    await Bun.sleep(500);
    const widened = await drawerState(page);
    check(
      "Widening past md drops the drawer and restores the rail",
      !widened.open && widened.railWidth > 200,
      widened,
    );
  },
};

export const NARROW_SIDEBAR_SCENARIOS: ReadonlyArray<Scenario> = [narrowSidebarDrawer];
