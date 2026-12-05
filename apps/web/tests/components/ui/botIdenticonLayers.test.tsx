import { describe, expect, test } from "bun:test";
import { BOT_SHAPES } from "@scuttle/shared/botAvatar";
import { renderToStaticMarkup } from "react-dom/server";
import { BotIdenticon } from "../../../src/components/ui/BotIdenticon.tsx";
import { BOT_SHAPE_GEOMETRY } from "../../../src/components/ui/botIdenticonShapes.ts";

const readCss = (name: string) =>
  Bun.file(new URL(`../../../src/components/ui/${name}`, import.meta.url)).text();

const CSS = `${await readCss("botIdenticonIdle.css")}\n${await readCss("botIdenticon.css")}`;

type Offset = readonly [left: number, top: number];

const layerOffsets = (html: string) => {
  const [figure, body, gaze, eyes, ...rest] = [
    ...html.matchAll(/style="left:(-?[\d.]+)cqw;top:(-?[\d.]+)cqw/g),
  ].map(([, left, top]): Offset => [Number(left), Number(top)]);
  if (figure === undefined || body === undefined || gaze === undefined || eyes === undefined) {
    throw new Error("Expected figure, body, gaze, and eye layers");
  }
  expect(rest).toEqual([]);

  return { figure, body, gaze, eyes };
};

const sum = (axis: 0 | 1, ...offsets: ReadonlyArray<Offset>) =>
  offsets.reduce((total, offset) => total + offset[axis], 0);

const renderShape = (shape: (typeof BOT_SHAPES)[number]) =>
  renderToStaticMarkup(<BotIdenticon avatar={{ shape, color: "teal" }} size="xl" />);

describe("bot identicon motion layers", () => {
  test("animates HTML boxes, never SVG groups, so WebKit can composite every beat", () => {
    const html = renderShape("orb");

    expect(html).toStartWith('<span aria-hidden="true"');
    for (const part of ["bi-figure", "bi-gaze", "bi-lids"]) {
      expect(html).toContain(`<span class="${part} `);
    }
    expect(html).not.toMatch(/<g class=/);
  });

  test("places the figure on the body's box so origins and percentages match its fill box", () => {
    for (const shape of BOT_SHAPES) {
      const { box } = BOT_SHAPE_GEOMETRY[shape];
      const { figure } = layerOffsets(renderShape(shape));

      expect(figure).toEqual([box.x, box.y]);
    }
    expect(CSS).toContain(".bot-identicon .bi-figure {\n  transform-origin: 50% 100%;");
  });

  test("anchors the body and eye canvases at the frame origin so a resting bot draws as before", () => {
    for (const shape of BOT_SHAPES) {
      const { figure, body, gaze, eyes } = layerOffsets(renderShape(shape));

      for (const axis of [0, 1] as const) {
        expect(sum(axis, figure, body)).toBeCloseTo(0, 1);
        expect(sum(axis, figure, gaze, eyes)).toBeCloseTo(0, 1);
      }
    }
  });

  test("measures frame units against the identicon so eye travel keeps its old distance", () => {
    const keyframes = CSS.match(/@keyframes [\s\S]*?\n\}/g) ?? [];

    expect(CSS).toContain(".bot-identicon {\n  container-type: size;");
    expect(keyframes.join("\n")).toContain("cqw");
    expect(keyframes.join("\n")).not.toMatch(/\dpx/);
  });

  test("wraps each body's outline in its bounding box", () => {
    for (const shape of BOT_SHAPES) {
      const { path, box } = BOT_SHAPE_GEOMETRY[shape];
      const numbers = path.match(/[\d.]+/g)?.map(Number) ?? [];
      const xs = numbers.filter((_, index) => index % 2 === 0);
      const ys = numbers.filter((_, index) => index % 2 === 1);

      expect(box.x).toBeGreaterThanOrEqual(Math.min(...xs) - 0.01);
      expect(box.y).toBeGreaterThanOrEqual(Math.min(...ys) - 0.01);
      expect(box.x + box.width).toBeLessThanOrEqual(Math.max(...xs) + 0.01);
      expect(box.y + box.height).toBeLessThanOrEqual(Math.max(...ys) + 0.01);
      expect(box.width).toBeGreaterThan(60);
      expect(box.height).toBeGreaterThan(60);
    }
  });
});
