import { expect, test } from "../helpers/scuttleFixture.ts";

test("Antigravity opens Google once and accepts a callback URL for sign-in", async ({ page }) => {
  const providerId = "antigravity";
  const url = "https://accounts.google.com/example";
  const session = {
    providerId,
    id: "login",
    startedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  let submitted = "";
  let connected = false;
  await page.addInitScript(() => {
    window.open = (href) => {
      document.body.dataset.opened = (document.body.dataset.opened ?? "") + String(href);
      return null;
    };
  });
  await page.route("**/api/provider-auth", (route) =>
    route.fulfill({
      json: [
        {
          providerId,
          capabilities: {
            login: { kind: "cli", command: "agy acp --login" },
            apiKey: null,
            signOut: true,
            installCommand: null,
          },
          status: { kind: "signed_out" },
          apiKey: null,
          login: null,
        },
      ],
    }),
  );
  await page.route("**/api/provider-auth/antigravity/login**", (route) => {
    if (route.request().url().endsWith("/code")) submitted = route.request().postData() ?? "";
    const state = connected
      ? { kind: "connected" }
      : { kind: "awaiting_user", url, code: null, acceptsCode: true, message: "" };
    return route.fulfill({ json: { ...session, state } });
  });
  await page.goto("/settings/providers");
  const signIn = page.getByRole("button", { name: /Sign in to Antigravity/ });
  await signIn.click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Sign in to Antigravity" });
  await expect(dialog.getByText("Waiting for browser confirmation…")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-opened", url);
  await dialog.getByRole("button", { name: "Open browser" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", url + url);
  const field = dialog.getByLabel("Paste the code from the browser");
  const callback = "https://antigravity.google/oauth-callback?code=sample";
  await field.fill(callback);
  await field.press("Enter");
  expect(submitted).toBe(JSON.stringify({ code: callback }));
  connected = true;
  await expect(
    dialog.getByRole("status").filter({ hasText: "Connected to Antigravity" }),
  ).toBeVisible();
});
