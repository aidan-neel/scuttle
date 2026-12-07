import { createAgent, waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { COMPOSER, type Scenario, type ScenarioContext, typeInComposer } from "./scenarioKit.ts";

/**
 * The gutter face over the Lead's slot: lit, within a pixel of the slot's top left, and across
 * inside its layer. The layer clips only its bottom, but WebKit clips it on both axes, so a face
 * left of the layer never paints there.
 */
const FACE_ON_SLOT = `(() => {
  const layer = document.querySelector("[data-reading-column] > [data-gutter-layer]");
  const face = layer?.querySelector(":scope > [data-bot-gutter]") ?? null;
  const slot = document.querySelector("[data-reading-column] [data-lead-slot]");
  if (face === null || slot === null) return { face: face !== null, slot: slot !== null, lit: false };
  const at = face.getBoundingClientRect();
  const to = slot.getBoundingClientRect();
  const box = layer.getBoundingClientRect();
  const opacity = Number(getComputedStyle(face).opacity);
  const onSlot = Math.abs(at.left - to.left) <= 1 && Math.abs(at.top - to.top) <= 1;
  const inLayer = at.left >= box.left && at.right <= box.right;
  return { face: true, slot: true, opacity, onSlot, inLayer, lit: opacity > 0.95 && onSlot && inLayer };
})()`;

const SAMPLE_MS = 500;
const WATCH_MS = 10_500;

const faceOnSlot = async (ctx: ScenarioContext) =>
  asRecord(await ctx.page.eval(FACE_ON_SLOT), "face on slot");

/** Samples the face every half second for ten seconds and returns the first sample it was dark. */
const watchFace = async (ctx: ScenarioContext) => {
  for (let elapsed = 0; elapsed < WATCH_MS; elapsed += SAMPLE_MS) {
    const sample = await faceOnSlot(ctx);
    if (sample.lit !== true) return { at: elapsed, ...sample };
    await Bun.sleep(SAMPLE_MS);
  }

  return null;
};

const firstReply = async (ctx: ScenarioContext) => {
  const { h, page, check } = ctx;
  const lead = await createAgent(h, ctx.fx, "First Reply Lead");
  await page.resize(1440, 900);
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector(COMPOSER, 15_000);
  await typeInComposer(page, "Say hello in two short paragraphs [silent][slow:2]");
  await page.press("Enter");
  await page.waitForSelector('[data-work-row="working"]', 15_000);
  await waitForIdle(h, lead.primaryThreadId);
  await page.waitForSelector(".relative:has(> [data-lead-slot]) .response-prose", 10_000);
  await Bun.sleep(800);
  await ctx.shot("first-reply-settled");
  const dark = await watchFace(ctx);
  check(
    "At 1440px the Lead's gutter face stays lit on its reply, inside its layer's width, for 10s after a bot's first reply",
    dark === null,
    dark,
  );
  await ctx.shot("first-reply-10s");
  await page.resize(800, 900);
  await Bun.sleep(600);
  await page.resize(1440, 900);
  await Bun.sleep(900);
  const resized = await faceOnSlot(ctx);
  check(
    "After an 800px to 1440px resize the face is back on its slot",
    resized.lit === true,
    resized,
  );
};

const leadFaceStays: Scenario = {
  id: 78,
  name: "Lead face: the gutter face stays on a bot's first reply",
  run: firstReply,
};

export const LEAD_FACE_SCENARIOS: ReadonlyArray<Scenario> = [leadFaceStays];
