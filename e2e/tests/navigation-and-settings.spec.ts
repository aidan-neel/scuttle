import { expect, test } from "../helpers/scuttleFixture.ts";
import { COMPOSER, headerNewThread, openHome } from "../helpers/ui.ts";

const SETTINGS_SECTIONS = ["appearance", "shortcuts", "git", "providers", "projects"];

test("the sidebar links reach issues, pull requests, and home", async ({ page }) => {
  await page.route("**/api/projects/*/git/pull-requests", (route) =>
    route.fulfill({
      json: { forge: "github", authSource: "gh-cli", repo: "scuttle-e2e/fixture", items: [] },
    }),
  );
  await openHome(page);

  await page.getByRole("link", { name: "Issues", exact: true }).click();
  await expect(page).toHaveURL(/\/issues$/);
  await expect(page.getByRole("heading", { level: 1, name: "Issues" })).toBeVisible();

  await page.getByRole("link", { name: "Pull requests", exact: true }).click();
  await expect(page).toHaveURL(/\/pulls$/);
  await expect(page.getByRole("button", { name: "Refresh pull requests" })).toBeVisible();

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

  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(COMPOSER)).toBeVisible();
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
