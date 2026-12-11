import { createThread, turnsOf, waitForIdle, waitForThread } from "./fixtures.ts";
import { asRecord, type JsonRecord, records } from "./json.ts";
import { COMPOSER, js, openThread, type Scenario, type ScenarioContext } from "./scenarioKit.ts";
import { composerEmpty, pasteImage } from "./scenariosComposerImages.ts";

const SNIPPET = Array.from({ length: 20 }, (_, index) => `log line ${index + 1}`).join("\n");
const SENT = "compare with this log please";

const pasteText = (ctx: ScenarioContext, text: string) =>
  ctx.page.eval(`(() => {
    const data = new DataTransfer();
    data.setData("text/plain", ${js(text)});
    document.querySelector(${js(COMPOSER)}).dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  })()`);

const zoomOn = async (ctx: ScenarioContext, name: string, selector: string) => {
  const rect = asRecord(
    await ctx.page.eval(
      `(() => { const r = document.querySelector(${js(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
    ),
    "rect",
  );
  const pad = 12;
  await ctx.zoom(
    name,
    {
      x: Math.max(0, Number(rect.x) - pad),
      y: Math.max(0, Number(rect.y) - pad),
      width: Number(rect.width) + pad * 2,
      height: Number(rect.height) + pad * 2,
    },
    2,
  );
};

const chipTurn = (detail: JsonRecord) =>
  turnsOf(detail).find((turn) => String(turn.userMessage).startsWith("compare"));

const promptChips: Scenario = {
  id: 97,
  name: "Image and snippet chips keep their place from the composer to the sent message",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const threadId = await createThread(h, fx, "Prompt chips base");
    await waitForIdle(h, threadId);
    await openThread(ctx, threadId);

    await page.click(COMPOSER);
    await page.type("compare ");
    await pasteImage(ctx);
    await page.type("with this log ");
    await pasteText(ctx, SNIPPET);
    await page.waitForSelector(`${COMPOSER} [data-embed-kind="snippet"]`, 5_000);
    await page.type(" please");
    check(
      "The composer numbers the image chip and labels the snippet chip",
      (await page.eval(
        `[...document.querySelectorAll(${js(`${COMPOSER} [data-embed-kind] > [data-label]`)})].map((l) => l.dataset.label).join("|")`,
      )) === "Image #1|Pasted · 20 lines",
    );
    await ctx.shot("chips-composer");
    await zoomOn(ctx, "chips-composer-zoom", COMPOSER);

    await page.press("Enter");
    await composerEmpty(ctx);
    const detail = await waitForThread(h, threadId, (d) => chipTurn(d)?.status === "completed");
    const turn = chipTurn(detail);
    const kinds = records(turn?.promptChips ?? [], "promptChips").map(
      (span) => asRecord(span.chip, "promptChips.chip").kind,
    );
    check(
      "The stored turn keeps an image and a snippet chip",
      Bun.deepEquals(kinds, ["image", "snippet"]),
      turn,
    );

    const bubble = `[data-turn-id=${js(String(turn?.id))}] [data-user-bubble]`;
    await page.waitForSelector(`${bubble} [data-chip-kind="snippet"]`, 10_000);
    const sent = await page.eval(`(() => {
      const bubble = document.querySelector(${js(bubble)});
      return {
        text: bubble.textContent.replace(/\\s+/g, " ").trim(),
        chips: [...bubble.querySelectorAll("[data-chip-kind] > [data-label]")].map((l) => l.dataset.label),
      };
    })()`);
    check(
      "The sent message shows both chips in place and no placeholder text",
      Bun.deepEquals(sent, { text: SENT, chips: ["Image #1", "Pasted · 20 lines"] }),
      sent,
    );
    await ctx.shot("chips-sent");
    await zoomOn(ctx, "chips-sent-zoom", bubble);

    await page.click(`${bubble} [data-chip-kind="snippet"]`);
    await page.waitFor(
      `document.querySelector('[role="dialog"] pre')?.textContent === ${js(SNIPPET)}`,
      5_000,
    );
    await ctx.shot("chips-snippet-preview");
    await page.press("Escape");
    await page.waitFor(`document.querySelector('[role="dialog"]') === null`, 5_000);

    await page.click(`${bubble} [data-chip-kind="image"]`);
    await page.waitFor(`document.querySelector('[role="dialog"] img') !== null`, 5_000);
    await ctx.shot("chips-image-preview");
    await page.press("Escape");
  },
};

export const PROMPT_CHIP_SCENARIOS: ReadonlyArray<Scenario> = [promptChips];
