import { describe, expect, test } from "bun:test";
import { BOT_SHAPES } from "@scuttle/shared/botAvatar";
import { renderToStaticMarkup } from "react-dom/server";
import { BotIdenticon } from "../../../src/components/ui/BotIdenticon.tsx";
import { BOT_SHAPE_GEOMETRY } from "../../../src/components/ui/botIdenticonShapes.ts";

const CSS = await Bun.file(
  new URL("../../../src/components/ui/botIdenticon.css", import.meta.url),
).text();

type Offset = readonly [left: number, top: number];

const layerOffsets = (html: string) => {
  const [figure, body, ...rest] = [
    ...html.matchAll(/style="left:(-?[\d.]+)cqw;top:(-?[\d.]+)cqw/g),
  ].map(([, left, top]): Offset => [Number(left), Number(top)]);
  if (figure === undefined || body === undefined) {
    throw new Error("Expected figure and body layers");
  }
  expect(rest).toEqual([]);

  return { figure, body };
};

const renderShape = (shape: (typeof BOT_SHAPES)[number]) =>
  renderToStaticMarkup(<BotIdenticon avatar={{ shape, color: "teal" }} size="xl" />);

describe("bot identicon layers", () => {
  test("draws the body and eyes in one SVG inside the figure box", () => {
    const html = renderShape("orb");

    expect(html).toStartWith('<span aria-hidden="true"');
    expect(html).toContain('<span class="bi-figure ');
    expect(html.match(/<svg /g)).toHaveLength(1);
    expect(html).toContain(`<g transform="translate(${BOT_SHAPE_GEOMETRY.orb.eyes.join(" ")})">`);
  });

  test("places the figure on the body's box so pose origins match its fill box", () => {
    for (const shape of BOT_SHAPES) {
      const { box } = BOT_SHAPE_GEOMETRY[shape];
      const { figure } = layerOffsets(renderShape(shape));

      expect(figure).toEqual([box.x, box.y]);
    }
    expect(CSS).toContain(".bot-identicon .bi-figure {\n  transform-origin: 50% 100%;");
  });

  test("anchors the body canvas at the frame origin", () => {
    for (const shape of BOT_SHAPES) {
      const { figure, body } = layerOffsets(renderShape(shape));

      for (const axis of [0, 1] as const) {
        expect(figure[axis] + body[axis]).toBeCloseTo(0, 1);
      }
    }
    expect(CSS).toContain(".bot-identicon {\n  container-type: size;");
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
