import { expect, test } from "../helpers/scuttleFixture.ts";
import {
  COMPOSER,
  COMPOSER_TRAY,
  fakeReply,
  openHome,
  startThreadFromHome,
  typeInComposer,
  waitForIdleThread,
} from "../helpers/ui.ts";

const MODEL_TRIGGER = `${COMPOSER_TRAY} button[aria-haspopup="dialog"]:not([aria-label])`;
const MODEL_SEARCH = 'input[aria-label="Search models"]';
const CHECKOUT_TRIGGER = '[aria-label^="Checkout:"]';

test("the model picker opens with search and closes on Escape", async ({ page }) => {
  await openHome(page);
  const search = page.locator(MODEL_SEARCH);

  await page.locator(MODEL_TRIGGER).click();
  await expect(search).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
});

test("the home composer hides the manual checkout picker and keeps the draft across the model picker", async ({
  page,
}) => {
  await openHome(page);
  await typeInComposer(page, "draft kept across the picker");

  await expect(page.locator(CHECKOUT_TRIGGER)).toHaveCount(0);
  await page.locator(MODEL_TRIGGER).click();
  await expect(page.locator(MODEL_SEARCH)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(MODEL_SEARCH)).toBeHidden();

  await expect(page.locator(COMPOSER)).toContainText("draft kept across the picker");
});

test("typing and submitting on a thread clears the composer and keeps focus", async ({
  page,
  request,
  scuttle,
}) => {
  const first = `Composer seed ${test.info().testId}`;
  const threadId = await startThreadFromHome(page, first);
  await expect(page.locator("main")).toContainText(fakeReply(first), { timeout: 20_000 });
  await waitForIdleThread(request, scuttle.serverUrl, threadId);
  const composer = page.locator(COMPOSER);

  await typeInComposer(page, "line one");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("line two");
  await expect(composer).toContainText("line one");
  await expect(composer).toContainText("line two");
  await expect(composer).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(composer).toHaveText("");
  await expect(composer).toBeFocused();
  await expect(page.locator("main")).toContainText(fakeReply("line two"), { timeout: 20_000 });
  const stored = await waitForIdleThread(request, scuttle.serverUrl, threadId);
  expect(stored.turns.at(-1)?.userMessage).toMatch(/^line one\n+line two$/);
});
