import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createThread, turnsOf, waitForIdle } from "./fixtures.ts";
import { asRecord, records, type JsonRecord } from "./json.ts";
import { encodePng, type Rgb } from "./png.ts";
import {
  bodyIncludes,
  openThread,
  type Scenario,
  type ScenarioContext,
  succeeds,
} from "./scenarioKit.ts";

const LIGHTBOX = "[data-image-lightbox]";
const COUNTER = "[data-image-counter]";
const STAGE = "[data-image-stage]";
const ZOOM = "[data-image-zoom]";
const GRID = '[data-image-grid="3"]';
const TRANSCRIPT = ".scroll-fade-y:has(article[data-turn-id])";

const probeTurn = async (ctx: ScenarioContext, index: number) => {
  const turn = `document.querySelectorAll("article[data-turn-id]")[${index}]`;
  await ctx.page.eval(`${turn}.scrollIntoView({ block: "end" })`);
  await ctx.page
    .waitFor(
      `(() => { const imgs = [...${turn}.querySelectorAll("img")]; return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0); })()`,
      10_000,
    )
    .catch(() => undefined);
  return asRecord(
    await ctx.page.eval(`(() => {
      ${TILE_COLLISIONS}
      const turn = ${turn};
      const imgs = [...turn.querySelectorAll("img")];
      const grid = turn.querySelector("[data-image-grid]");
      return {
        cards: turn.querySelectorAll('[data-image-card="single"]').length,
        tiles: turn.querySelectorAll('[data-image-card="tile"]').length,
        grids: turn.querySelectorAll("[data-image-grid]").length,
        columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0,
        captions: [...turn.querySelectorAll("[data-image-caption]")].map((el) => el.textContent),
        fallbacks: [...turn.querySelectorAll("[data-image-fallback]")].map((el) => el.textContent),
        loaded: imgs.filter((img) => img.complete && img.naturalWidth > 0).length,
        widths: imgs.map((img) => img.naturalWidth),
        heights: imgs.map((img) => Math.round(img.getBoundingClientRect().height)),
        srcs: imgs.map((img) => new URL(img.src).pathname),
        collisions: tileCollisions(turn),
      };
    })()`),
    `turn ${index}`,
  );
};

const TILE_COLLISIONS = `const tileCollisions = (turn) => {
  const grid = turn.querySelector("[data-image-grid]");
  if (!grid) return 0;
  const box = grid.getBoundingClientRect();
  const tiles = [...grid.querySelectorAll('[data-image-card="tile"]')].map((el) => el.getBoundingClientRect());
  const escapes = tiles.filter((r) => r.left < box.left - 0.5 || r.right > box.right + 0.5).length;
  const hits = tiles.flatMap((a, i) => tiles.slice(i + 1).filter((b) =>
    a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5));
  return escapes + hits.length;
};`;

const counterText = (ctx: ScenarioContext) => ctx.page.text(COUNTER);

const waitForCounter = async (ctx: ScenarioContext, label: string, text: string) => {
  const reached = await succeeds(
    ctx.page.waitFor(
      `document.querySelector(${JSON.stringify(COUNTER)})?.textContent === "${text}"`,
      4_000,
    ),
  );
  ctx.check(label, reached, await counterText(ctx));
};

const asPoint = (value: unknown) => {
  const point = asRecord(value, "point");
  return { x: Number(point.x), y: Number(point.y) };
};

const zoomedImage = async (ctx: ScenarioContext) =>
  asRecord(
    await ctx.page.eval(`(() => {
      const box = document.querySelector("${LIGHTBOX} img").getBoundingClientRect();
      return { left: Math.round(box.left), width: Math.round(box.width), label: document.querySelector("${ZOOM}").textContent };
    })()`),
    "zoomed image",
  );

const checkZoom = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const image = `${LIGHTBOX} img`;
  const fitted = await zoomedImage(ctx);
  await page.click(image);
  await Bun.sleep(300);
  const clicked = await zoomedImage(ctx);
  check(
    "Clicking the image zooms in",
    Number(clicked.width) > Number(fitted.width) * 2 && clicked.label !== "Fit",
    { fitted, clicked },
  );

  await page.scrollBy(STAGE, -300);
  await Bun.sleep(100);
  const wheeled = await zoomedImage(ctx);
  check("The wheel zooms further", Number(wheeled.width) > Number(clicked.width), wheeled);

  const center = asPoint(
    await page.eval(`(() => {
      const box = document.querySelector("${STAGE}").getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    })()`),
  );
  await page.drag(center, { x: center.x + 120, y: center.y });
  const dragged = await zoomedImage(ctx);
  check(
    "Dragging moves the zoomed image",
    Number(dragged.left) > Number(wheeled.left) + 80 && dragged.width === wheeled.width,
    { wheeled, dragged },
  );
  await ctx.shot("lightbox-zoomed");

  await page.click(ZOOM);
  await Bun.sleep(300);
  const reset = await zoomedImage(ctx);
  check(
    "The percentage fits it again",
    reset.width === fitted.width && reset.label === "Fit",
    reset,
  );
  await page.click(image);
};

const checkLightbox = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  // Only reader input stops the transcript following its end, so wheel up before scrolling to the
  // grid, then wait out the wheel guard that briefly turns off pointer events.
  await page.scrollBy(TRANSCRIPT, -400);
  await page.eval(`document.querySelector('${GRID}').scrollIntoView({ block: "center" })`);
  await Bun.sleep(300);
  await page.click(`${GRID} [data-image-card="tile"]`);
  await page.waitForSelector(LIGHTBOX, 5_000);
  await waitForCounter(ctx, "Clicking tile 1 opens the lightbox on 1 / 3", "1 / 3");
  await page.waitFor(
    `(() => { const img = document.querySelector("${LIGHTBOX} img"); return img && img.naturalWidth > 0; })()`,
  );
  check(
    "The lightbox shows the full-resolution image and its caption",
    (await page.eval(`document.querySelector("${LIGHTBOX} img").naturalWidth`)) === 640 &&
      String(await page.text(LIGHTBOX)).includes("Before"),
  );
  check(
    "The preview fits the image without filling the window",
    (await page.eval(`(() => {
      const box = document.querySelector("${LIGHTBOX}");
      return box.clientWidth <= 640 && box.clientHeight <= innerHeight * 0.81;
    })()`)) === true,
  );
  await ctx.shot("lightbox");
  await page.press("ArrowRight");
  await waitForCounter(ctx, "ArrowRight moves to 2 / 3", "2 / 3");
  await page.press("ArrowLeft");
  await waitForCounter(ctx, "ArrowLeft moves back to 1 / 3", "1 / 3");
  await page.click(`${LIGHTBOX} button[aria-label="Next image"]`);
  await waitForCounter(ctx, "Next moves to 2 / 3", "2 / 3");
  await page.click(`${LIGHTBOX} button[aria-label="Previous image"]`);
  await waitForCounter(ctx, "Previous moves back to 1 / 3", "1 / 3");
  await checkZoom(ctx);
  await page.press("ArrowRight");
  await waitForCounter(ctx, "Arrow keys still work after clicking the image", "2 / 3");
  check("The next image opens fitted", (await page.text(ZOOM)) === "Fit", await page.text(ZOOM));

  await page.eval(`(() => {
    window.__e2eDownloads = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) window.__e2eDownloads.push([this.download, this.href.slice(0, 5)]);
      else click.call(this);
    };
  })()`);
  await page.click(`${LIGHTBOX} button[aria-label="Download image"]`);
  const download = await page
    .waitFor("window.__e2eDownloads.length > 0 && JSON.stringify(window.__e2eDownloads)", 5_000)
    .catch(() => null);
  check("Download saves the shown image", download === '[["After.png","blob:"]]', download);

  await page.press("Escape");
  await page.waitForGone(LIGHTBOX, 5_000);
  check("Escape closes the lightbox", !(await page.exists(LIGHTBOX)));
};

const attachmentsOf = (turn: JsonRecord | undefined) =>
  turn?.assistantAttachments === undefined
    ? []
    : records(turn.assistantAttachments, "assistantAttachments");

const agentImages: Scenario = {
  id: 34,
  name: "Agent images render as cards, grids, and a lightbox",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const shots = NodePath.join(h.tempRoot, "shots");
    NodeFS.mkdirSync(shots, { recursive: true });
    const write = (name: string, color: Rgb, width = 640, height = 400) => {
      const path = NodePath.join(shots, name);
      NodeFS.writeFileSync(path, encodePng(width, height, color));
      return path;
    };
    const login = write("login.png", [70, 110, 190]);
    const before = write("before.png", [190, 90, 70]);
    const after = write("after.png", [70, 160, 110]);
    const wide = write("wide.png", [160, 130, 60], 900, 300);
    const sentOnly = write("sent-only.png", [120, 80, 170]);
    const sentInline = write("sent-inline.png", [60, 150, 170]);
    const fake = NodePath.join(shots, "secret.png");
    NodeFS.writeFileSync(fake, "API_KEY=not-an-image\n");
    const relative = NodePath.relative(fx.repoDir, wide);
    const tall = write("tall.png", [90, 90, 150], 300, 900);
    const caption = (label: string) =>
      `${label}: a long variant caption that keeps going well past the width of one grid tile`;

    const send = async (prompt: string) => {
      await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt });
      return await waitForIdle(h, threadId);
    };
    const threadId = await createThread(h, fx, `[send-inline:${login}|Login page]`);
    await waitForIdle(h, threadId);
    await openThread(ctx, threadId);
    const gridDetail = await send(
      `[image:${before}|Before][image:${after}|After][image:${relative}|Wide]`,
    );
    const liveGrid = await probeTurn(ctx, 1);
    check(
      "Local images replace their placeholders live when the reply settles",
      liveGrid.tiles === 3 && liveGrid.loaded === 3 && JSON.stringify(liveGrid.fallbacks) === "[]",
      liveGrid,
    );
    const detail = await send(
      `[send:${sentOnly}|Sent only][send-inline:${sentInline}|Sent and pasted][image:${fake}|Fake]`,
    );
    const [first, , third] = turnsOf(detail);
    check(
      "scuttle_send_image records the attachment on its turn",
      attachmentsOf(first).length === 1 && attachmentsOf(first)[0]?.caption === "Login page",
      first?.assistantAttachments,
    );
    const gridMessage = String(turnsOf(gridDetail)[1]?.assistantMessage);
    check(
      "Local image paths in a settled reply point at stored attachments",
      gridMessage.match(/\]\(\/api\/attachments\/[0-9a-f-]{36}\)/g)?.length === 3 &&
        !gridMessage.includes(`](${shots}`),
      gridMessage,
    );
    check(
      "Both images sent in the third turn are recorded",
      attachmentsOf(third).length === 2,
      third?.assistantAttachments,
    );
    check(
      "A text file named .png is never stored",
      String(third?.assistantMessage).includes(`![Fake](${fake})`),
      third?.assistantMessage,
    );

    await send(
      `[image:${before}|${caption("Variant A")}][image:${wide}|${caption("Variant B")}][image:${tall}|${caption("Variant C")}]`,
    );

    const live = await probeTurn(ctx, 2);
    check("Images arrive live without a reload", live.loaded === 2, live);

    NodeFS.rmSync(shots, { recursive: true, force: true });
    await openThread(ctx, threadId);
    await bodyIncludes(page, "Login page");

    const single = await probeTurn(ctx, 0);
    check(
      "A pasted image renders as one loaded card with its caption",
      single.cards === 1 &&
        single.loaded === 1 &&
        JSON.stringify(single.captions) === '["Login page"]',
      single,
    );
    check("A single card stays within 26rem", Number(asHeights(single)[0]) <= 416, single.heights);
    await ctx.shot("single");

    const grid = await probeTurn(ctx, 1);
    check(
      "Three consecutive images render as one grid of three loaded tiles",
      grid.grids === 1 && grid.tiles === 3 && grid.cards === 0 && grid.loaded === 3,
      grid,
    );
    check(
      "The grid has three columns and uniform tiles",
      grid.columns === 3 && new Set(asHeights(grid)).size === 1,
      grid,
    );
    check(
      "Every tile shows its caption",
      JSON.stringify(grid.captions) === '["Before","After","Wide"]',
      grid.captions,
    );
    await ctx.shot("grid");
    await checkLightbox(ctx);

    const sent = await probeTurn(ctx, 2);
    const srcs = Array.isArray(sent.srcs) ? sent.srcs : [];
    check(
      "An image sent without Markdown still renders, and one sent and pasted renders once",
      sent.loaded === 2 &&
        srcs.length === 2 &&
        new Set(srcs).size === 2 &&
        JSON.stringify(sent.captions) === '["Sent and pasted","Sent only"]',
      sent,
    );
    check(
      "The rejected file shows a labelled fallback instead of a broken image",
      JSON.stringify(sent.fallbacks) === '["Fake"]',
      sent.fallbacks,
    );
    await ctx.shot("sent");

    for (const width of [1200, 700]) {
      await page.resize(width, 800);
      await Bun.sleep(400);
      const captioned = await probeTurn(ctx, 3);
      check(
        `Long-captioned tiles of mixed shapes never overlap at ${width}px`,
        captioned.tiles === 3 && captioned.loaded === 3 && captioned.collisions === 0,
        captioned,
      );
      await ctx.shot(`captioned-${width}`);
    }

    await page.resize(390, 800);
    await Bun.sleep(400);
    const narrow = await probeTurn(ctx, 1);
    check("The grid drops to two columns on a narrow window", narrow.columns === 2, narrow.columns);
    await ctx.shot("narrow");
  },
};

const asHeights = (probe: JsonRecord): ReadonlyArray<number> =>
  Array.isArray(probe.heights) ? probe.heights.map(Number) : [];

export const MEDIA_SCENARIOS: ReadonlyArray<Scenario> = [agentImages];
