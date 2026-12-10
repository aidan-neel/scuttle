import { expect, test } from "../helpers/scuttleFixture.ts";
import {
  COMPOSER,
  fakeReply,
  startThreadFromHome,
  typeInComposer,
  waitForIdleThread,
} from "../helpers/ui.ts";

test("a prompt streams a reply that survives a reload", async ({ page, request, scuttle }) => {
  const prompt = `Chat persistence ${test.info().testId}`;
  const threadId = await startThreadFromHome(page, prompt);
  const main = page.locator("main");

  await expect(main).toContainText(prompt);
  await expect(main).toContainText(fakeReply(prompt), { timeout: 20_000 });

  const stored = await waitForIdleThread(request, scuttle.serverUrl, threadId);
  expect(stored.turns).toHaveLength(1);
  expect(stored.turns[0]?.userMessage).toBe(prompt);
  expect(stored.turns[0]?.assistantMessage).toContain(fakeReply(prompt));

  await page.reload();
  await expect(page.locator(COMPOSER)).toBeVisible();
  await expect(main).toContainText(prompt);
  await expect(main).toContainText(fakeReply(prompt));
  await expect(page.locator(`li[data-thread-id="${threadId}"]`)).toBeVisible();
});

test("a follow-up prompt adds a second persisted turn", async ({ page, request, scuttle }) => {
  const first = `First turn ${test.info().testId}`;
  const second = `Second turn ${test.info().testId}`;
  const threadId = await startThreadFromHome(page, first);
  const main = page.locator("main");
  await expect(main).toContainText(fakeReply(first), { timeout: 20_000 });
  await waitForIdleThread(request, scuttle.serverUrl, threadId);

  await typeInComposer(page, second);
  await page.keyboard.press("Enter");

  await expect(page.locator(COMPOSER)).toHaveText("");
  await expect(main).toContainText(fakeReply(second), { timeout: 20_000 });
  const stored = await waitForIdleThread(request, scuttle.serverUrl, threadId);
  expect(stored.turns.map((turn) => turn.userMessage)).toEqual([first, second]);

  await page.reload();
  await expect(main).toContainText(fakeReply(first));
  await expect(main).toContainText(fakeReply(second));
});
