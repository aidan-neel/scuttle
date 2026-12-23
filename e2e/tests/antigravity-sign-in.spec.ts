import { expect, test } from "../helpers/scuttleFixture.ts";

test("Antigravity opens Google once and accepts a callback URL for manual sign-in", async ({
  page,
}) => {
  const providerId = "antigravity";
  const url = "https://accounts.google.com/example";
  const session = {
    providerId,
    id: "login",
    startedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  let acceptsCode = false;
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
            login: { kind: "cli", command: "agy login" },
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
    if (route.request().method() === "POST" && route.request().url().endsWith("/login")) {
      acceptsCode = route.request().postData() === JSON.stringify({ remote: true });
    }
    if (route.request().url().endsWith("/code")) submitted = route.request().postData() ?? "";
    const state = connected
      ? { kind: "connected" }
      : { kind: "awaiting_user", url, code: null, acceptsCode, message: "" };
    return route.fulfill({ json: { ...session, state } });
  });
  await page.goto("/settings/providers");
  const signIn = page.getByRole("button", { name: /Sign in to Antigravity/ });
  await signIn.click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Sign in to Antigravity" });
  await expect(dialog.getByText("Waiting for Google…")).toBeVisible();
  await expect(page.locator("body")).not.toHaveAttribute("data-opened");
  await dialog.getByRole("button", { name: "Open Google sign-in" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", url);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await signIn.click();
  await dialog.getByRole("button", { name: "Use a code instead" }).click();
  const field = dialog.getByLabel("Authorization code or full callback URL");
  await expect(field).toHaveAttribute("type", "password");
  const callback = "https://example.test/callback?code=sample";
  await field.fill(callback);
  await field.press("Enter");
  await expect(dialog.getByText("Checking your Google sign-in…")).toBeVisible();
  expect(submitted).toBe(JSON.stringify({ code: callback }));
  connected = true;
  await expect(
    dialog.getByRole("status").filter({ hasText: "Connected to Antigravity" }),
  ).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-opened", url + url);
});
