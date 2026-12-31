import { type APIRequestContext, expect, type Page } from "@playwright/test";

export const COMPOSER = "[data-composer-input]";
export const COMPOSER_TRAY = "[data-composer-tray]";

export const openHome = async (page: Page) => {
  await page.goto("/");
  await expect(page.locator(COMPOSER)).toBeVisible({ timeout: 20_000 });
};

export const typeInComposer = async (page: Page, text: string) => {
  const composer = page.locator(COMPOSER);
  await composer.click();
  await page.keyboard.type(text);
  await expect(composer).toContainText(text);
};

export const startThreadFromHome = async (page: Page, prompt: string): Promise<string> => {
  await openHome(page);
  await headerNewThread(page).click();
  await typeInComposer(page, prompt);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/threads\/(?!pending-)[^/]+$/, { timeout: 15_000 });

  return new URL(page.url()).pathname.slice("/threads/".length);
};

export const fakeReply = (prompt: string) => `prompt="${prompt}"`;

export interface TurnSnapshot {
  readonly userMessage: string;
  readonly assistantMessage: string;
  readonly status: string;
}

export interface ThreadSnapshot {
  readonly status: string;
  readonly turns: ReadonlyArray<TurnSnapshot>;
}

const asTurn = (value: unknown): TurnSnapshot => ({
  userMessage: String(Reflect.get(Object(value), "userMessage") ?? ""),
  assistantMessage: String(Reflect.get(Object(value), "assistantMessage") ?? ""),
  status: String(Reflect.get(Object(value), "status") ?? ""),
});

export const readThread = async (
  request: APIRequestContext,
  serverUrl: string,
  threadId: string,
): Promise<ThreadSnapshot> => {
  const res = await request.get(`${serverUrl}/api/threads/${threadId}`);
  expect(res.status(), `GET /api/threads/${threadId}`).toBe(200);
  const body: unknown = await res.json();
  const thread: unknown = Reflect.get(Object(body), "thread");
  const status: unknown = Reflect.get(Object(Reflect.get(Object(thread), "status")), "kind");
  const turns: unknown = Reflect.get(Object(body), "turns");

  return {
    status: String(status),
    turns: Array.isArray(turns) ? turns.map(asTurn) : [],
  };
};

export const waitForIdleThread = async (
  request: APIRequestContext,
  serverUrl: string,
  threadId: string,
): Promise<ThreadSnapshot> => {
  await expect
    .poll(async () => {
      const snapshot = await readThread(request, serverUrl, threadId);
      const running = snapshot.turns.some((turn) => turn.status === "running");
      return snapshot.status === "idle" && !running;
    })
    .toBe(true);

  return readThread(request, serverUrl, threadId);
};

export const headerNewThread = (page: Page) =>
  page.locator('[data-sidebar-actions] > button[aria-label="New thread"]');

export const openFromSearch = async (page: Page, name: string) => {
  await page.locator('[data-sidebar-actions] > button[aria-label^="Search"]').click();
  await page.getByRole("combobox", { name: /^Search/ }).fill(name);
  await page.getByRole("option", { name, exact: true }).click();
};
