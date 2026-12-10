import { expect, test } from "../helpers/scuttleFixture.ts";
import { COMPOSER, headerNewThread, openHome } from "../helpers/ui.ts";

test("the server health endpoint answers 200", async ({ request, scuttle }) => {
  const res = await request.get(`${scuttle.serverUrl}/api/health`);

  expect(res.status()).toBe(200);
});

test("the health endpoint answers through the web origin", async ({ request }) => {
  const res = await request.get("/api/health");

  expect(res.status()).toBe(200);
});

test("the app boots to an interactive home shell", async ({ page }) => {
  await openHome(page);

  await expect(headerNewThread(page)).toBeEnabled();
  await expect(page.locator('a[aria-label="Settings"]')).toBeVisible();
  await page.locator(COMPOSER).click();
  await expect(page.locator(COMPOSER)).toBeFocused();
});

test("the web build serves every script it references", async ({ page, webMode }) => {
  const scripts: Array<{ url: string; status: number }> = [];
  page.on("response", (res) => {
    if (res.request().resourceType() === "script") {
      scripts.push({ url: res.url(), status: res.status() });
    }
  });

  await openHome(page);

  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((s) => s.status !== 200)).toEqual([]);
  const paths = scripts.map((s) => new URL(s.url).pathname);
  if (webMode === "vite") {
    expect(paths).toContain("/@vite/client");
    expect(paths.some((path) => path.startsWith("/src/"))).toBe(true);
    return;
  }

  expect(paths.every((path) => path.startsWith("/assets/") && path.endsWith(".js"))).toBe(true);
  expect(paths.some((path) => path.startsWith("/src/") || path.startsWith("/@"))).toBe(false);
});
