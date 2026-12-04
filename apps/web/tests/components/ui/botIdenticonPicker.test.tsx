import { describe, expect, test } from "bun:test";
import { BOT_COLORS, BOT_SHAPES } from "@scuttle/shared/botAvatar";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BotIdenticonPicker,
  BotIdenticonPreview,
  withColor,
  withShape,
} from "../../../src/components/ui/BotIdenticonPicker.tsx";

const VALUE = { shape: "cloud", color: "blue" } as const;

const radioFor = (html: string, attribute: string, value: string) => {
  const match = html.match(new RegExp(`<[^>]*role="radio"[^>]*${attribute}="${value}"[^>]*>`));
  if (match === null) throw new Error(`No radio rendered for ${attribute}=${value}`);
  return match[0];
};

describe("BotIdenticonPicker", () => {
  test("offers every shape and every color as labelled radios", () => {
    const html = renderToStaticMarkup(<BotIdenticonPicker value={VALUE} onChange={() => {}} />);

    expect(html).toContain('aria-label="Bot shape"');
    expect(html).toContain('aria-label="Bot color"');
    expect(html.match(/role="radio"/g)).toHaveLength(BOT_SHAPES.length + BOT_COLORS.length);
    for (const shape of BOT_SHAPES) radioFor(html, "data-bot-shape", shape);
    for (const color of BOT_COLORS) radioFor(html, "data-bot-color", color);
  });

  test("checks only the current shape and color", () => {
    const html = renderToStaticMarkup(<BotIdenticonPicker value={VALUE} onChange={() => {}} />);

    expect(radioFor(html, "data-bot-shape", "cloud")).toContain('aria-checked="true"');
    expect(radioFor(html, "data-bot-shape", "orb")).toContain('aria-checked="false"');
    expect(radioFor(html, "data-bot-color", "blue")).toContain('aria-checked="true"');
    expect(radioFor(html, "data-bot-color", "pink")).toContain('aria-checked="false"');
  });

  test("previews every shape option in the selected color", () => {
    const html = renderToStaticMarkup(
      <BotIdenticonPicker value={{ shape: "orb", color: "violet" }} onChange={() => {}} />,
    );

    expect(html.match(/data-color="violet"/g)).toHaveLength(BOT_SHAPES.length);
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
  test("renders a large, labelled preview that pops in and idles", () => {
    const html = renderToStaticMarkup(
      <BotIdenticonPreview avatar={{ shape: "drop", color: "teal" }} />,
    );

    expect(html).toContain('aria-label="Teal Drop bot"');
    expect(html).toContain("size-24");
    expect(html).toContain("bi-entrance");
    expect(html).toContain('data-mood="idle"');
    expect(html).toContain("data-idle=");
  });
});
