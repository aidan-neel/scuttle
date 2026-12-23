import { describe, expect, test } from "bun:test";
import { BOT_SHAPES } from "@scuttle/shared/botAvatar";
import { renderToStaticMarkup } from "react-dom/server";
import { BotIdenticon } from "../../../src/components/ui/BotIdenticon.tsx";
import { BOT_SHAPE_GEOMETRY } from "../../../src/components/ui/botIdenticonShapes.ts";

const render = (size: "xl" | "row") =>
  renderToStaticMarkup(<BotIdenticon avatar={{ shape: "orb", color: "teal" }} size={size} />);

describe("bot identicon layers", () => {
  test("draws a large face as one SVG with the body clipped under both eyes", () => {
    const html = render("xl");

    expect(html).toStartWith('<span aria-hidden="true"');
    expect(html.match(/<svg /g)).toHaveLength(1);
    expect(html.indexOf("<image ")).toBeGreaterThan(html.indexOf('clip-path="url(#'));
    expect(html.indexOf("<rect ")).toBeGreaterThan(html.indexOf("<image "));
    expect(html.match(/<rect /g)).toHaveLength(2);
  });

  test("draws a small face as the dithered body with both eyes in an overlay", () => {
    const html = render("row");

    expect(html.match(/<svg /g)).toHaveLength(1);
    expect(html.indexOf("<svg ")).toBeGreaterThan(html.indexOf("<img "));
    expect(html.match(/<rect /g)).toHaveLength(2);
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
