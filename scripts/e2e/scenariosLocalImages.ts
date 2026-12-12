import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createThread, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { encodePng } from "./png.ts";
import { openThread, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";

const LAST_TURN = `[...document.querySelectorAll("article[data-turn-id]")].at(-1)`;
const LIGHTBOX_IMG = "[data-image-lightbox] img";

const lastTurnImage = (ctx: ScenarioContext) =>
  ctx.page.eval(`(() => {
    const img = ${LAST_TURN}?.querySelector("[data-image-card] img");
    if (!img) return { found: false, fallbacks: ${LAST_TURN}?.querySelectorAll("[data-image-fallback]").length ?? 0 };
    const url = new URL(img.src);
    return { found: true, path: url.pathname, pathParam: url.searchParams.get("path"), loaded: img.complete && img.naturalWidth > 0, width: img.naturalWidth };
  })()`);

const waitForLoadedImage = (ctx: ScenarioContext, prefix: string) =>
  succeeds(
    ctx.page.waitFor(
      `(() => {
        const img = ${LAST_TURN}?.querySelector("[data-image-card] img");
        return Boolean(img && img.complete && img.naturalWidth > 0 &&
          new URL(img.src).pathname.startsWith(${JSON.stringify(prefix)}));
      })()`,
      10_000,
    ),
  );

const localImages: Scenario = {
  id: 93,
  name: "A reply's local image path loads while it streams and after it settles",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const shot = NodePath.join(h.tempRoot, "model-shots", "shot.png");
    NodeFS.mkdirSync(NodePath.dirname(shot), { recursive: true });
    NodeFS.writeFileSync(shot, encodePng(480, 300, [60, 130, 200]));
    const reply = NodePath.join(h.tempRoot, "local-image-reply.md");
    NodeFS.writeFileSync(
      reply,
      `Here is the preview.\n\n![preview](${shot})\n\n${"⏸".repeat(8)}Done.`,
    );

    const threadId = await createThread(h, fx, "Hello [silent]");
    await waitForIdle(h, threadId);
    await openThread(ctx, threadId);
    await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: `[stream:${reply}]` });
    await waitForRunning(h, threadId);

    const loadedLive = await waitForLoadedImage(ctx, `/api/threads/${threadId}/local-image`);
    const live = asRecord(await lastTurnImage(ctx), "live image");
    check(
      "While the reply streams, the local path loads through the thread's local-image route",
      loadedLive &&
        live.path === `/api/threads/${threadId}/local-image` &&
        live.pathParam === shot &&
        live.width === 480,
      live,
    );
    await ctx.shot("model-local-images-loaded");

    await page.eval(`${LAST_TURN}?.querySelector("[data-image-card]")?.click()`);
    const lightboxLoaded = await succeeds(
      page.waitFor(
        `(() => { const img = document.querySelector(${JSON.stringify(LIGHTBOX_IMG)}); return Boolean(img && img.naturalWidth === 480); })()`,
        5_000,
      ),
    );
    check("The lightbox opens the local image at full size", lightboxLoaded);
    await page.press("Escape");

    await waitForIdle(h, threadId, 60_000);
    const loadedSettled = await waitForLoadedImage(ctx, "/api/attachments/");
    const settled = asRecord(await lastTurnImage(ctx), "settled image");
    check(
      "After the reply settles, the same image loads from its stored copy",
      loadedSettled && String(settled.path).startsWith("/api/attachments/"),
      settled,
    );
  },
};

export const LOCAL_IMAGE_SCENARIOS: ReadonlyArray<Scenario> = [localImages];
