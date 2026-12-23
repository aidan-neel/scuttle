import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BotIdenticonPicker,
  BotIdenticonPreview,
  withColor,
  withShape,
} from "../../../src/components/ui/BotIdenticonPicker.tsx";
import { PICKER_BOT_COLORS } from "../../../src/components/ui/ditherPixels.ts";

const VALUE = { shape: "cloud", color: "blue" } as const;

const radioFor = (html: string, attribute: string, value: string) => {
  const match = html.match(new RegExp(`<[^>]*role="radio"[^>]*${attribute}="${value}"[^>]*>`));
  if (match === null) throw new Error(`No radio rendered for ${attribute}=${value}`);
  return match[0];
};

describe("BotIdenticonPicker", () => {
  test("offers the curated dither colors as labelled radios", () => {
    const html = renderToStaticMarkup(<BotIdenticonPicker value={VALUE} onChange={() => {}} />);

    expect(html).toContain('aria-label="Agent color"');
    expect(html.match(/role="radio"/g)).toHaveLength(PICKER_BOT_COLORS.length);
    for (const color of PICKER_BOT_COLORS) radioFor(html, "data-bot-color", color);
  });

  test("checks only the current color", () => {
    const html = renderToStaticMarkup(<BotIdenticonPicker value={VALUE} onChange={() => {}} />);

    expect(radioFor(html, "data-bot-color", "blue")).toContain('aria-checked="true"');
    expect(radioFor(html, "data-bot-color", "pink")).toContain('aria-checked="false"');
  });
});

describe("picker selection", () => {
  test("swaps one axis and keeps the other", () => {
    expect(withShape(VALUE, "heart")).toEqual({ shape: "heart", color: "blue" });
    expect(withColor(VALUE, "teal")).toEqual({ shape: "cloud", color: "teal" });
  });

  test("ignores values that are not a known shape or color", () => {
    expect(withShape(VALUE, "bottts-neutral")).toBe(VALUE);
    expect(withColor(VALUE, null)).toBe(VALUE);
  });
});

describe("BotIdenticonPreview", () => {
  test("renders a large, labelled preview in its idle face", () => {
    const html = renderToStaticMarkup(
      <BotIdenticonPreview avatar={{ shape: "drop", color: "teal" }} />,
    );

    expect(html).toContain('aria-label="Teal agent"');
    expect(html).toContain("size-20");
    expect(html).toContain('data-mood="idle"');
  });
});
