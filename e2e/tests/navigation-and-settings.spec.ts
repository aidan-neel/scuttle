import { expect, test } from "../helpers/scuttleFixture.ts";
import { COMPOSER, headerNewThread, openHome } from "../helpers/ui.ts";

const SETTINGS_SECTIONS = ["appearance", "shortcuts", "git", "providers", "projects"];

test("the sidebar links reach issues and home", async ({ page }) => {
  await openHome(page);

  await page.getByRole("link", { name: "Issues", exact: true }).click();
  await expect(page).toHaveURL(/\/issues$/);
  await expect(page.getByRole("heading", { level: 1, name: "Issues" })).toBeVisible();

  await expect(page.getByRole("link", { name: "Pull requests", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Skills", exact: true })).toBeVisible();

  await headerNewThread(page).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(COMPOSER)).toBeVisible();
});

test("settings sections open from the cog and close back home", async ({ page }) => {
  await openHome(page);

  await page.locator('a[aria-label="Settings"]').click();
  await expect(page).toHaveURL(/\/settings\/general$/);
  for (const section of SETTINGS_SECTIONS) {
    await page.locator(`a[href="/settings/${section}"]:visible`).first().click();
    await expect(page).toHaveURL(new RegExp(`/settings/${section}$`));
    await expect(page.locator("main")).toBeVisible();
  }

  await page.getByRole("button", { name: "Back to workspace" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(COMPOSER)).toBeVisible();
});

test("old Model stack links open General without a Model stack navigation entry", async ({
  page,
}) => {
  await page.goto("/settings/stack?scope=agent&agentId=ag-1");
  await expect(page).toHaveURL(/\/settings\/general$/);
  await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Model stack" })).toHaveCount(0);
  await expect(page.locator('a[href="/settings/stack"]')).toHaveCount(0);
});

test("the expanded sidebar keeps text off masked and transform layers", async ({ page }) => {
  await openHome(page);
  await expect(page.locator("html")).toHaveAttribute("data-render", /^(hardware|software)$/);
  await page.evaluate(() => {
    document.documentElement.dataset.render = "hardware";
  });

  const rail = page.locator("[data-sidebar-rail]");
  const workspace = rail.getByRole("navigation", { name: "Workspace" });
  await expect(rail).toHaveCSS("will-change", "auto");
  await expect(workspace).toHaveCSS("mask-image", "none");
});

test("the sidebar collapses and expands", async ({ page }) => {
  await openHome(page);
  const collapse = page.locator('[data-sidebar-toggle="collapse"]:visible');
  const expand = page.locator('[data-sidebar-toggle="expand"]:visible');
  const newThread = headerNewThread(page);

  await collapse.click();
  await expect(expand).toBeVisible();
  await expect(newThread).toBeHidden();

  await expand.click();
  await expect(collapse).toBeVisible();
  await expect(newThread).toBeVisible();
  await expect(page.locator(COMPOSER)).toBeVisible();
});

test("picking a light theme repaints the app and survives a reload", async ({ page }) => {
  await page.goto("/settings/appearance");
  const themes = page.getByRole("radiogroup", { name: "Theme" });
  const root = page.locator("html");
  await expect(themes).toBeVisible();

  const daylight = themes.getByRole("radio", { name: /^Daylight/ });
  await daylight.click();
  await expect(daylight).toHaveAttribute("aria-checked", "true");
  await expect(root).toHaveAttribute("data-appearance", "light");

  await page.reload();
  await expect(root).toHaveAttribute("data-appearance", "light");
  await expect(themes.getByRole("radio", { name: /^Daylight/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  await themes
    .getByRole("radio", { name: /^Obsidian/ })
    .first()
    .click();
  await expect(root).toHaveAttribute("data-appearance", "dark");
});
