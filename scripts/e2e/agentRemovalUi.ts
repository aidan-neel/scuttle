import type { Page } from "./cdpDriver.ts";
import { asRecord, getString } from "./json.ts";
import { js, TAB } from "./scenarioKit.ts";

const DIALOG = '[role="dialog"], [role="alertdialog"]';

const dialogWith = (text: string) =>
  `[...document.querySelectorAll(${js(DIALOG)})].find((el) => (el.textContent ?? "").includes(${js(text)}))`;

export const openProfileDialog = async (page: Page, agentName: string) => {
  await page.bringToFront();
  const trigger = `button[aria-label=${js(`${agentName} options`)}]`;
  await page.waitForSelector(trigger, 20_000);
  await page.click(trigger);
  await page.waitFor(`document.querySelector('[role="menuitem"]') !== null`, 5_000);
  const item = await page.pick('[role="menuitem"]', { text: "Profile", exact: true });
  if (item === null) throw new Error("The agent menu has no Profile item");
  await page.click(item);
  await page.waitFor(`${dialogWith("Scuttlehead profile")} !== undefined`, 5_000);
  await Bun.sleep(500);
};

/** The same dialog, reached from the sidebar row's context menu. */
export const openSidebarProfileDialog = async (page: Page, agentName: string) => {
  await page.bringToFront();
  const row = await page.pick("a, button", { text: agentName });
  if (row === null) throw new Error(`No sidebar row for ${agentName}`);
  await page.click(row, "right");
  await page.waitFor(`document.querySelector('[role="menuitem"]') !== null`, 5_000);
  const item = await page.pick('[role="menuitem"]', { text: "Profile", exact: true });
  if (item === null) throw new Error("The sidebar menu has no Profile item");
  await page.click(item);
  await page.waitFor(`${dialogWith("Scuttlehead profile")} !== undefined`, 5_000);
  await Bun.sleep(500);
};

export const closeDialog = async (page: Page) => {
  await page.press("Escape");
  await page.waitFor(`document.querySelector(${js(DIALOG)}) === null`, 5_000);
};

export const readProfileDialog = async (page: Page) => {
  const value = asRecord(
    await page.eval(`(() => {
      const dialog = ${dialogWith("Scuttlehead profile")};
      const buttons = [...dialog.querySelectorAll("button")].map((b) => (b.textContent ?? "").trim());
      const label = [...dialog.querySelectorAll("*")].find(
        (el) => el.children.length === 0 && (el.textContent ?? "").trim() === "Crew",
      );
      let row = label;
      while (row && !/\\d+ threads?/.test(row.textContent ?? "")) row = row.parentElement;
      return {
        crew: /\\d+ threads?/.exec(row?.textContent ?? "")?.[0] ?? "",
        buttons: buttons.join("|"),
      };
    })()`),
    "profileDialog",
  );
  return {
    crew: getString(value, "crew"),
    buttons: getString(value, "buttons").split("|"),
  };
};

const clickInDialog = async (page: Page, dialogText: string, button: string) => {
  const found = await page.eval(`(() => {
    const hit = [...(${dialogWith(dialogText)}?.querySelectorAll("button") ?? [])].find(
      (b) => (b.textContent ?? "").trim() === ${js(button)},
    );
    hit?.setAttribute("data-e2e-dialog-button", "1");
    return hit !== undefined;
  })()`);
  if (found !== true) throw new Error(`No "${button}" button in the "${dialogText}" dialog`);
  await page.click('[data-e2e-dialog-button="1"]');
};

/** Clicks the profile footer's Remove Scuttlehead, then confirms it, and waits for the home route. */
export const removeAgentFromProfile = async (page: Page, agentName: string) => {
  const title = `Remove ${agentName}?`;
  await clickInDialog(page, "Scuttlehead profile", "Remove Scuttlehead");
  await page.waitFor(`${dialogWith(title)} !== undefined`, 5_000);
  await page.waitFor(`${dialogWith("Scuttlehead profile")} === undefined`, 5_000);
  await Bun.sleep(300);
  await clickInDialog(page, title, "Remove Scuttlehead");
  await page.waitFor(`location.pathname === "/"`, 60_000);
  await page.waitFor(`document.querySelector(${js(DIALOG)}) === null`, 10_000);
};

/** Opens a dialog from the sidebar's New Scuttlehead and closes it, so focus returns to New Scuttlehead. */
export const openAndCloseNewBot = async (page: Page) => {
  await page.click('button[aria-label="New Scuttlehead"]');
  await page.waitFor(`document.querySelector(${js(DIALOG)}) !== null`, 5_000);
  await Bun.sleep(300);
  await closeDialog(page);
  await page.waitFor(
    `document.activeElement?.getAttribute("aria-label") === "New Scuttlehead"`,
    3_000,
  );
};

/** Picks Remove Scuttlehead from the bot's own tab menu, confirms it, and waits for the home route. */
export const removeAgentFromTabMenu = async (page: Page, agentName: string) => {
  const title = `Remove ${agentName}?`;
  const trigger = `button[aria-label=${js(`${agentName} options`)}]`;
  await page.waitForSelector(trigger, 20_000);
  await page.click(trigger);
  await page.waitFor(`document.querySelector('[role="menuitem"]') !== null`, 5_000);
  const item = await page.pick('[role="menuitem"]', { text: "Remove Scuttlehead", exact: true });
  if (item === null) throw new Error("The agent menu has no Remove Scuttlehead item");
  await page.click(item);
  await page.waitFor(`${dialogWith(title)} !== undefined`, 5_000);
  await Bun.sleep(300);
  await clickInDialog(page, title, "Remove Scuttlehead");
  await page.waitFor(`location.pathname === "/"`, 60_000);
  await page.waitFor(`document.querySelector(${js(DIALOG)}) === null`, 10_000);
};

export const openTabLabels = async (page: Page): Promise<ReadonlyArray<string>> => {
  const value = await page.eval(
    `[...document.querySelectorAll(${js(TAB)})].map((tab) => (tab.textContent ?? "").trim())`,
  );
  return Array.isArray(value) ? value.map(String) : [];
};
