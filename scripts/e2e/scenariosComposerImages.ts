import {
  createAgent,
  createThread,
  turnsOf,
  waitForIdle,
  waitForRunning,
  waitForThread,
} from "./fixtures.ts";
import { asRecord, records, type JsonRecord } from "./json.ts";
import { encodePng } from "./png.ts";
import {
  bodyIncludes,
  COMPOSER,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";

const EMBEDDED = `${COMPOSER} img`;
const PNG = encodePng(320, 200, [90, 140, 200]).toString("base64");

export const loaded = (selector: string) =>
  `(() => { const imgs = [...document.querySelectorAll(${js(selector)})]; return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0); })()`;

export const pasteImage = async (ctx: ScenarioContext) => {
  await ctx.page.click(COMPOSER);
  await ctx.page.eval(`(() => {
    const bytes = Uint8Array.from(atob(${js(PNG)}), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "image.png", { type: "image/png" }));
    document.querySelector(${js(COMPOSER)}).dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  })()`);
  await ctx.page.waitFor(loaded(EMBEDDED), 10_000);
};

export const composerEmpty = (ctx: ScenarioContext) =>
  ctx.page.waitFor(
    `(document.querySelector(${js(COMPOSER)})?.innerText ?? "").replace(/\\u200b/g, "").trim() === "" && document.querySelector(${js(EMBEDDED)}) === null`,
    10_000,
  );

const probeMessage = async (ctx: ScenarioContext, turnId: string) => {
  const message = `[data-turn-id=${js(turnId)}] [data-user-message]`;
  await ctx.page.waitFor(loaded(`${message} img`), 10_000).catch(() => undefined);
  // Turns use content-visibility: auto, so innerText is empty until the turn is first painted.
  await ctx.page
    .waitFor(
      `[...document.querySelectorAll(${js(`${message} img, ${message} [data-user-bubble]`)})].every((el) => el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }))`,
      10_000,
    )
    .catch(() => undefined);
  return asRecord(
    await ctx.page.eval(`(() => {
      const message = document.querySelector(${js(message)});
      const bubble = message?.querySelector("[data-user-bubble]");
      const strip = [...(message?.querySelectorAll("img") ?? [])].filter((img) => !img.closest("[data-user-bubble]"));
      return {
        bubble: bubble ? bubble.textContent.replace(/\\s+/g, " ").trim() : null,
        chips: [...(bubble?.querySelectorAll("[data-chip-kind] [data-label]") ?? [])].map((label) => label.dataset.label),
        thumbnails: strip.length,
        loaded: strip.filter((img) => img.complete && img.naturalWidth === 240).length,
        literal: (message?.textContent ?? "").includes("[Image"),
        painted: [...(message?.querySelectorAll("img, [data-user-bubble]") ?? [])].every((el) => el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })),
      };
    })()`),
    "message",
  );
};

const imageTurns = (detail: JsonRecord) =>
  turnsOf(detail).filter(
    (turn) => turn.attachments !== undefined && records(turn.attachments, "attachments").length > 0,
  );

const checkSent = async (
  ctx: ScenarioContext,
  label: string,
  detail: JsonRecord,
  text: string | null,
) => {
  const turn = imageTurns(detail).find((t) => t.userMessage === (text ?? ""));
  ctx.check(
    `${label}: the stored message is the typed text with one attachment`,
    turn !== undefined && records(turn.attachments, "attachments").length === 1,
    turnsOf(detail).map((t) => [t.userMessage, t.attachments]),
  );
  if (turn === undefined) return;
  const probe = await probeMessage(ctx, String(turn.id));
  ctx.check(
    `${label}: one loaded thumbnail, an Image #1 chip, and no [Image: ...] text`,
    probe.loaded === 1 &&
      probe.thumbnails === 1 &&
      probe.literal === false &&
      probe.painted === true &&
      probe.bubble === (text ?? "") &&
      Bun.deepEquals(probe.chips, ["Image #1"]),
    probe,
  );
};

const hasMessage = (text: string) => (detail: JsonRecord) =>
  imageTurns(detail).some((turn) => turn.userMessage === text && turn.status !== "running");

const failNextTurnRequest = (ctx: ScenarioContext) =>
  ctx.page.eval(`(() => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : (input.url ?? String(input));
      if (init?.method === "POST" && url.endsWith("/turns")) {
        window.fetch = original;
        return Promise.resolve(new Response(JSON.stringify({ error: "Simulated failure" }), { status: 409, headers: { "content-type": "application/json" } }));
      }
      return original(input, init);
    };
  })()`);

const composerImages: Scenario = {
  id: 35,
  name: "Pasted images send as thumbnails on thread, agent, and home pages",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const threadId = await createThread(h, fx, "Composer images base");
    await waitForIdle(h, threadId);
    await openThread(ctx, threadId);

    await typeInComposer(page, "it should be like this when waiting:");
    await pasteImage(ctx);
    await page.type("byut using our loader");
    await ctx.shot("composer");
    await page.press("Enter");
    await composerEmpty(ctx);
    const idleText = "it should be like this when waiting: byut using our loader";
    await waitForThread(h, threadId, hasMessage(idleText));
    await checkSent(ctx, "Thread, idle", await waitForIdle(h, threadId), idleText);
    await ctx.shot("thread-idle");

    await pasteImage(ctx);
    await page.press("Enter");
    await composerEmpty(ctx);
    await waitForThread(h, threadId, hasMessage(""));
    await checkSent(ctx, "Thread, image only", await waitForIdle(h, threadId), null);
    await ctx.shot("thread-image-only");

    await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: "long work one [slow:20]" });
    await waitForRunning(h, threadId);
    await bodyIncludes(page, "long work one");
    await pasteImage(ctx);
    await page.type("steer with this");
    await page.press("Enter");
    await composerEmpty(ctx);
    await waitForThread(h, threadId, hasMessage("steer with this"));
    await checkSent(ctx, "Thread, steered", await waitForIdle(h, threadId), "steer with this");

    await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: "long work two [slow:12]" });
    await waitForRunning(h, threadId);
    await bodyIncludes(page, "long work two");
    await pasteImage(ctx);
    await page.type("queue with this");
    await page.press("Enter", ["Alt"]);
    await composerEmpty(ctx);
    await page.waitForSelector("[data-reading-column] [data-queued-bubble]", 5_000);
    check(
      "The queued row shows its attachment and no [Image: ...] text",
      (await page.eval(
        `(() => { const t = document.querySelector('[data-reading-column] [data-queued-bubble]').innerText; return t.includes("1 attachment") && t.includes("queue with this") && !t.includes("[Image"); })()`,
      )) === true,
    );
    await ctx.shot("queued");
    await waitForThread(h, threadId, hasMessage("queue with this"));
    await checkSent(ctx, "Thread, queued", await waitForIdle(h, threadId), "queue with this");

    await failNextTurnRequest(ctx);
    await pasteImage(ctx);
    await page.type("keep me on failure");
    await page.press("Enter");
    await bodyIncludes(page, "Simulated failure");
    await page.waitFor(loaded(EMBEDDED), 5_000).catch(() => undefined);
    check(
      "A failed send puts the text and the loaded image back in the composer",
      (await page.eval(loaded(EMBEDDED))) === true &&
        String(await page.text(COMPOSER)).includes("keep me on failure"),
      await page.text(COMPOSER),
    );
    await ctx.shot("failed-restored");
    await page.press("Enter");
    await composerEmpty(ctx);
    await waitForThread(h, threadId, hasMessage("keep me on failure"));
    await checkSent(ctx, "Thread, resent", await waitForIdle(h, threadId), "keep me on failure");

    const { agentId, primaryThreadId } = await createAgent(h, fx, "Image Captain");
    await page.goto(ctx.url(`/bots/${agentId}`));
    await page.waitForSelector(COMPOSER, 30_000);
    await Bun.sleep(400);
    await pasteImage(ctx);
    await page.type("agent sees this");
    await page.press("Enter");
    await composerEmpty(ctx);
    await waitForThread(h, primaryThreadId, hasMessage("agent sees this"));
    const agentDetail = await waitForIdle(h, primaryThreadId);
    await checkSent(ctx, "Agent, idle", agentDetail, "agent sees this");
    await ctx.shot("agent-idle");

    await h.apiOk("POST", `/api/threads/${primaryThreadId}/turns`, {
      prompt: "agent long work [slow:20]",
    });
    await waitForRunning(h, primaryThreadId);
    await bodyIncludes(page, "agent long work");
    await pasteImage(ctx);
    await page.type("agent steer");
    await page.press("Enter");
    await composerEmpty(ctx);
    await waitForThread(h, primaryThreadId, hasMessage("agent steer"));
    const steered = await waitForIdle(h, primaryThreadId);
    await checkSent(ctx, "Agent, steered", steered, "agent steer");

    await page.eval(
      `localStorage.setItem("scuttle.defaultModelSelection.v1", ${js(JSON.stringify(fx.model))})`,
    );
    await page.goto(ctx.url("/"));
    await page.waitForSelector(COMPOSER, 30_000);
    await page.click('button[aria-label="New thread"]');
    await page.waitFor(`location.pathname === "/"`, 10_000);
    await page.waitForSelector(COMPOSER, 30_000);
    await Bun.sleep(400);
    await pasteImage(ctx);
    await page.type("new thread with this");
    await page.press("Enter");
    await page.waitFor(
      `location.pathname.startsWith("/threads/") && !location.pathname.startsWith("/threads/pending-")`,
      20_000,
    );
    const newId = String(await page.eval(`location.pathname.split("/")[2]`));
    await checkSent(ctx, "Home", await waitForIdle(h, newId), "new thread with this");
    await ctx.shot("home");
  },
};

export const COMPOSER_IMAGE_SCENARIOS: ReadonlyArray<Scenario> = [composerImages];
