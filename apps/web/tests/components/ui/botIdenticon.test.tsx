import { describe, expect, test } from "bun:test";
import { BOT_COLORS } from "@scuttle/shared/botAvatar";
import { renderToStaticMarkup } from "react-dom/server";
import { BotIdenticon } from "../../../src/components/ui/BotIdenticon.tsx";
import {
  BOT_DITHER_PALETTES,
  botDitherUri,
  MARK_PATH,
  personDitherUri,
} from "../../../src/components/ui/ditherPixels.ts";
import { BOT_MOODS } from "../../../src/lib/botMood.ts";

describe("dither palettes", () => {
  test("provides a 4-stop Bayer dither palette and accent for every bot color", () => {
    expect(Object.keys(BOT_DITHER_PALETTES).toSorted()).toEqual([...BOT_COLORS].toSorted());

    for (const color of BOT_COLORS) {
      const uri = botDitherUri(color, 20);
      expect(uri).toStartWith("data:image/svg+xml;utf8,");
    }

    expect(personDitherUri()).toStartWith("data:image/svg+xml;utf8,");
  });
});

describe("BotIdenticon", () => {
  test("renders small faces as crisp dithered rounded squares with eyes", () => {
    const html = renderToStaticMarkup(
      <BotIdenticon avatar={{ shape: "heart", color: "pink" }} size="lg" />,
    );

    expect(html).toContain('data-shape="heart"');
    expect(html).toContain('data-color="pink"');
    expect(html).toContain("rounded-[28%]");
    expect(html).toContain("data:image/svg+xml;utf8,");
    expect(html).toContain('aria-hidden="true"');
  });

  test("renders large faces with the tilted Scuttle mark clip path", () => {
    const html = renderToStaticMarkup(
      <BotIdenticon avatar={{ shape: "orb", color: "blue" }} size="xl" />,
    );

    expect(html).toContain(`d="${MARK_PATH}"`);
    expect(html).toContain("size-16");
    expect(html).not.toContain("rounded-[28%]");
  });

  test("sizes crew row faces at 20px and rail faces at 22px", () => {
    const at = (size: "row" | "rail") =>
      renderToStaticMarkup(<BotIdenticon avatar={{ shape: "orb", color: "blue" }} size={size} />);

    expect(at("row")).toContain("size-5");
    expect(at("rail")).toContain("size-[1.375rem]");
  });

  test("exposes mood state on every face", () => {
    for (const mood of BOT_MOODS) {
      const html = renderToStaticMarkup(
        <BotIdenticon avatar={{ shape: "orb", color: "blue" }} size="xl" mood={mood} />,
      );
      expect(html).toContain(`data-mood="${mood}"`);
    }
  });

  test("exposes a label as an image role", () => {
    const html = renderToStaticMarkup(
      <BotIdenticon avatar={{ shape: "orb", color: "white" }} size="hero" label="White orb bot" />,
    );

    expect(html).toStartWith('<span role="img" aria-label="White orb bot"');
    expect(html.slice(0, html.indexOf(">"))).not.toContain("aria-hidden");
  });
});
