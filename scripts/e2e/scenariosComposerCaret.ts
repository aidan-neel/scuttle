import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { createThread, waitForIdle } from "./fixtures.ts";
import {
  COMPOSER,
  js,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";

const PREFERENCES = "scuttle.preferences.v1";
const THEMES = ["obsidian", "daylight"] as const;

interface CaretProbe {
  readonly focused: boolean;
  readonly caretColor: Rgb | null;
  readonly color: Rgb | null;
  readonly background: Rgb | null;
  readonly ownLayer: boolean;
  readonly rect: { readonly x: number; readonly y: number; readonly height: number } | null;
  readonly topmost: boolean;
}

const PROBE_CARET = `(() => {
  const input = document.querySelector(${js(COMPOSER)});
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgb = (css) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = css;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return a === 0 ? null : [r, g, b];
  };
  const selection = getSelection();
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  const box = range ? range.getBoundingClientRect() : null;
  let surface = input;
  let background = null;
  while (surface && background === null) {
    background = rgb(getComputedStyle(surface).backgroundColor);
    surface = surface.parentElement;
  }
  const style = input ? getComputedStyle(input) : null;
  const hit = box && box.height > 0
    ? document.elementFromPoint(box.x + 0.5, box.y + box.height / 2)
    : null;
  return {
    focused: document.activeElement === input,
    caretColor: style ? rgb(style.caretColor) : null,
    color: style ? rgb(style.color) : null,
    background,
    ownLayer: style !== null && (style.willChange !== "auto" || style.transform !== "none"),
    rect: box && box.height > 0 ? { x: box.x, y: box.y, height: box.height } : null,
    topmost: hit !== null && input !== null && input.contains(hit),
  };
})()`;

type Rgb = readonly [number, number, number];

const luminance = (color: Rgb) => {
  const [r = 0, g = 0, b = 0] = color.map((value) => {
    const unit = value / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: Rgb | null, b: Rgb | null) => {
  if (a === null || b === null) return 0;
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** A painted caret blinks, so captures of its box differ over a second; an invisible one never does. */
const caretBlinks = async (ctx: ScenarioContext, rect: NonNullable<CaretProbe["rect"]>) => {
  const clip = { x: Math.max(0, rect.x - 3), y: rect.y, width: 6, height: rect.height };
  const scratch = NodePath.join(NodeOS.tmpdir(), `scuttle-caret-${crypto.randomUUID()}.png`);
  const frames = new Set<string>();
  for (let i = 0; i < 8; i++) {
    await ctx.page.screenshotClip(scratch, clip, 4);
    frames.add(Buffer.from(await Bun.file(scratch).arrayBuffer()).toString("base64"));
    await Bun.sleep(180);
  }
  NodeFS.rmSync(scratch, { force: true });
  return frames.size > 1;
};

const checkCaretIn = async (ctx: ScenarioContext, theme: string, width: number, path: string) => {
  const { page, check } = ctx;
  await page.resize(width, 900);
  await page.goto(ctx.url("/"));
  await page.eval(
    `localStorage.setItem(${js(PREFERENCES)}, JSON.stringify({ theme: ${js(theme)} }))`,
  );
  await page.goto(ctx.url(path));
  await page.waitForSelector(COMPOSER, 20_000);
  await Bun.sleep(800);
  await typeInComposer(page, "Caret check");
  await Bun.sleep(300);
  const probe = (await page.eval(PROBE_CARET)) as CaretProbe;
  const where = `${theme} ${width}px ${path === "/" ? "home" : "thread"}`;
  ctx.note(`CARET ${where} ${JSON.stringify(probe)}`);
  check(
    `${where}: the composer holds focus with a collapsed caret`,
    probe.focused && probe.rect !== null,
    probe,
  );
  check(
    `${where}: caret-color is the text color, at least 7:1 against the composer`,
    js(probe.caretColor) === js(probe.color) && contrast(probe.caretColor, probe.background) >= 7,
    { ...probe, contrast: contrast(probe.caretColor, probe.background) },
  );
  check(`${where}: nothing paints over the caret`, probe.topmost, probe);
  check(
    `${where}: the editable stays off its own compositing layer, where WebKit drops the caret`,
    !probe.ownLayer,
    probe,
  );
  const blinks = probe.rect !== null && (await caretBlinks(ctx, probe.rect));
  check(`${where}: the caret is painted (its box blinks)`, blinks, probe.rect);
  if (probe.rect !== null) {
    await ctx.zoom(
      `caret-${theme}-${width}-${path === "/" ? "home" : "thread"}`,
      {
        x: Math.max(0, probe.rect.x - 160),
        y: probe.rect.y - 16,
        width: 200,
        height: probe.rect.height + 32,
      },
      3,
    );
  }
};

const composerCaret: Scenario = {
  id: 89,
  name: "Composer caret is painted with high contrast in Obsidian and Daylight",
  run: async (ctx) => {
    const { h, fx } = ctx;
    const threadId = await createThread(h, fx, "Caret thread");
    await waitForIdle(h, threadId);
    for (const theme of THEMES) {
      await checkCaretIn(ctx, theme, 1440, "/");
      await checkCaretIn(ctx, theme, 1440, `/threads/${threadId}`);
      await checkCaretIn(ctx, theme, 390, `/threads/${threadId}`);
    }
    await ctx.page.resize(1440, 900);
  },
};

export const COMPOSER_CARET_SCENARIOS: ReadonlyArray<Scenario> = [composerCaret];
