import type { APIRequestContext, Page, WebSocketRoute } from "@playwright/test";
import { expect, test } from "../helpers/scuttleFixture.ts";
import type { ScuttleInstance } from "../helpers/instance.ts";
import { COMPOSER, readThread, waitForIdleThread } from "../helpers/ui.ts";

const QUESTION = "Which port should the server use?";
const QUESTION_ARGS = {
  questions: [{ id: "port", question: QUESTION, options: [{ label: "4000" }, { label: "5000" }] }],
};
const ASK_PROMPT = `Pick a port [mcp:scuttle_ask_user|${Buffer.from(JSON.stringify(QUESTION_ARGS)).toString("base64")}]`;

const CONVERSATIONS = ["agent", "thread"] as const;

interface Conversation {
  readonly path: string;
  readonly threadId: string;
}

const postOk = async (request: APIRequestContext, url: string, data: unknown): Promise<unknown> => {
  const response = await request.post(url, { data });
  expect(response.ok(), `POST ${url}: ${response.status()}`).toBe(true);
  return response.json();
};

const readString = (value: unknown, key: string) => String(Reflect.get(Object(value), key));

const startConversation = async (
  request: APIRequestContext,
  scuttle: ScuttleInstance,
  kind: (typeof CONVERSATIONS)[number],
): Promise<Conversation> => {
  const modelSelection = {
    providerId: scuttle.providerId,
    providerKind: scuttle.providerKind,
    model: scuttle.modelSlug,
  };
  if (kind === "agent") {
    const agent = await postOk(request, `${scuttle.serverUrl}/api/agents`, {
      projectId: scuttle.projectId,
      name: `Lead ${test.info().testId}`,
      modelSelection,
      startOnboarding: false,
    });
    return {
      path: `/bots/${readString(agent, "id")}`,
      threadId: readString(agent, "primaryThreadId"),
    };
  }

  const detail = await postOk(request, `${scuttle.serverUrl}/api/threads`, {
    projectId: scuttle.projectId,
    prompt: "Say hello",
    runtime: "local",
    branch: "main",
    modelSelection,
    runtimeMode: "full-access",
  });
  const threadId = readString(Reflect.get(Object(detail), "thread"), "id");
  await waitForIdleThread(request, scuttle.serverUrl, threadId);
  return { path: `/threads/${threadId}`, threadId };
};

const sendTurn = (
  request: APIRequestContext,
  scuttle: ScuttleInstance,
  threadId: string,
  turn: { readonly prompt: string; readonly mode?: "queue" },
) => postOk(request, `${scuttle.serverUrl}/api/threads/${threadId}/turns`, turn);

const waitForQuestion = (request: APIRequestContext, scuttle: ScuttleInstance, threadId: string) =>
  expect
    .poll(async () => (await readThread(request, scuttle.serverUrl, threadId)).status, {
      timeout: 20_000,
    })
    .toBe("needs-input");

const questionCard = (page: Page) => page.getByRole("region", { name: "Question from the agent" });

const answerCard = async (
  page: Page,
  request: APIRequestContext,
  scuttle: ScuttleInstance,
  threadId: string,
) => {
  const card = questionCard(page);
  await expect(card).toContainText(QUESTION);
  await card.getByRole("radio", { name: "5000" }).click();
  await card.getByRole("button", { name: "Send answer" }).click();

  await expect(card).toHaveCount(0);
  await expect(page.locator('[aria-label="Answered question"]')).toContainText("5000");
  await expect
    .poll(async () => (await readThread(request, scuttle.serverUrl, threadId)).status)
    .not.toBe("needs-input");
};

for (const kind of CONVERSATIONS) {
  test.describe(`a pending question on an ${kind === "agent" ? "agent's main" : "ordinary"} thread`, () => {
    test("arrives live and survives a reload", async ({ page, request, scuttle }) => {
      const { path, threadId } = await startConversation(request, scuttle, kind);
      await page.goto(path);
      await expect(page.locator(COMPOSER)).toBeVisible({ timeout: 20_000 });

      await sendTurn(request, scuttle, threadId, { prompt: ASK_PROMPT });
      await expect(questionCard(page)).toContainText(QUESTION, { timeout: 20_000 });
      await page.reload();

      await answerCard(page, request, scuttle, threadId);
    });

    test("shows after the socket reconnects", async ({ page, request, scuttle }) => {
      const sockets = new Set<WebSocketRoute>();
      let online = true;
      await page.routeWebSocket(/\/ws(\?|$)/, (socket) => {
        if (!online) {
          void socket.close();
          return;
        }
        sockets.add(socket);
        socket.connectToServer();
      });
      const { path, threadId } = await startConversation(request, scuttle, kind);
      await page.goto(path);
      await expect(page.locator(COMPOSER)).toBeVisible({ timeout: 20_000 });

      online = false;
      await Promise.all([...sockets].map((socket) => socket.close()));
      await sendTurn(request, scuttle, threadId, { prompt: ASK_PROMPT });
      await waitForQuestion(request, scuttle, threadId);
      online = true;

      await answerCard(page, request, scuttle, threadId);
    });

    test("stays answerable while another message waits in the queue", async ({
      page,
      request,
      scuttle,
    }) => {
      const { path, threadId } = await startConversation(request, scuttle, kind);
      await page.goto(path);
      await sendTurn(request, scuttle, threadId, { prompt: ASK_PROMPT });
      await expect(questionCard(page)).toContainText(QUESTION, { timeout: 20_000 });

      await sendTurn(request, scuttle, threadId, { prompt: "Then run the tests", mode: "queue" });
      await expect(page.locator("main")).toContainText("Then run the tests");

      await answerCard(page, request, scuttle, threadId);
    });
  });
}
