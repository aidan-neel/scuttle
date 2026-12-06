import { describe, expect, test } from "bun:test";
import Color from "colorjs.io";
import { THEMES, type ThemeDefinition } from "../../src/lib/themes.ts";

const stylesheet = (name: string) => Bun.file(new URL(`../../src/${name}`, import.meta.url)).text();
const indexCss = await stylesheet("index.css");
const themesCss = await stylesheet("themes.css");

const WCAG_AA = 4.5;
const SURFACES = ["canvas", "chrome", "panel", "raised"] as const;
const TEXT_TIERS = ["fg", "fg-secondary", "fg-muted", "fg-faint"] as const;
const STATUS_TEXT = ["input", "warning", "success"] as const;

type Tokens = ReadonlyMap<string, string>;

const blockBody = (css: string, selector: string) => {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) return "";

  return css.slice(start, css.indexOf("}", start));
};

const declarations = (body: string) =>
  [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(
    ([, name = "", value = ""]) => [name, value.trim()] as const,
  );

const themeTokens = (theme: ThemeDefinition): Tokens =>
  new Map([
    ...declarations(blockBody(indexCss, "@theme")),
    ...declarations(blockBody(themesCss, `html[data-appearance="${theme.appearance}"]`)),
    ...declarations(blockBody(themesCss, `html[data-theme="${theme.id}"]`)),
  ]);

const tokenValue = (tokens: Tokens, name: string) => {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`No ${name} token is defined for this theme.`);

  return value;
};

const resolveColor = (tokens: Tokens, value: string): Color => {
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  if (reference?.[1]) return resolveColor(tokens, tokenValue(tokens, reference[1]));

  const mix = /^color-mix\(in (\w+),\s*(.+?)\s+([\d.]+)%,\s*(.+)\)$/.exec(value);
  if (!mix) return new Color(value);

  const [, space = "", first = "", percent = "", second = ""] = mix;
  const firstWeight = Number(percent) / 100;

  return Color.mix(resolveColor(tokens, first), resolveColor(tokens, second), 1 - firstWeight, {
    space,
    outputSpace: "srgb",
  });
};

const contrast = (tokens: Tokens, text: string, surface: string) => {
  const color = (token: string) => resolveColor(tokens, tokenValue(tokens, `--color-${token}`));

  return color(text).contrast(color(surface), "WCAG21");
};

describe("theme text contrast", () => {
  test("covers a stylesheet block for every non-default theme", () => {
    for (const theme of THEMES.filter((t) => t.id !== "obsidian")) {
      expect(blockBody(themesCss, `html[data-theme="${theme.id}"]`)).toContain("--color-fg-faint");
    }
  });

  describe.each(THEMES.map((theme) => [theme.id, themeTokens(theme)] as const))(
    "%s",
    (_, tokens) => {
      test.each(SURFACES)("every text tier meets WCAG AA on %s", (surface) => {
        const failing = TEXT_TIERS.map((tier) => ({ tier, ratio: contrast(tokens, tier, surface) }))
          .filter(({ ratio }) => ratio < WCAG_AA)
          .map(({ tier, ratio }) => `${tier} ${ratio.toFixed(2)}:1`);

        expect(failing).toEqual([]);
      });

      test.each(SURFACES)("status text meets WCAG AA on %s", (surface) => {
        const failing = STATUS_TEXT.map((tone) => ({
          tone,
          ratio: contrast(tokens, tone, surface),
        }))
          .filter(({ ratio }) => ratio < WCAG_AA)
          .map(({ tone, ratio }) => `${tone} ${ratio.toFixed(2)}:1`);

        expect(failing).toEqual([]);
      });

      test.each(SURFACES)("text tiers keep descending contrast on %s", (surface) => {
        const ratios = TEXT_TIERS.map((tier) => contrast(tokens, tier, surface));
        const descending = ratios.toSorted((a, b) => b - a);

        expect(ratios).toEqual(descending);
      });
    },
  );
});

const compositeOver = (tint: Color, surface: Color): Color => {
  const alpha = tint.alpha;
  const top = tint.to("srgb").coords;
  const bottom = surface.to("srgb").coords;
  const mix = (index: 0 | 1 | 2) => (top[index] ?? 0) * alpha + (bottom[index] ?? 0) * (1 - alpha);

  return new Color("srgb", [mix(0), mix(1), mix(2)]);
};

describe("theme diff row contrast", () => {
  describe.each(
    THEMES.filter((theme) => theme.appearance === "light").map(
      (theme) => [theme.id, themeTokens(theme)] as const,
    ),
  )("%s", (_, tokens) => {
    test.each(SURFACES)(
      "added and removed text meets WCAG AA on a diff tint over %s",
      (surface) => {
        const base = resolveColor(tokens, tokenValue(tokens, `--color-${surface}`));
        const failing = (["add", "remove"] as const)
          .map((kind) => {
            const tint = compositeOver(
              resolveColor(tokens, tokenValue(tokens, `--diff-${kind}-bg`)),
              base,
            );
            const text = resolveColor(tokens, tokenValue(tokens, `--diff-${kind}-fg`));

            return { kind, ratio: text.contrast(tint, "WCAG21") };
          })
          .filter(({ ratio }) => ratio < WCAG_AA)
          .map(({ kind, ratio }) => `${kind} ${ratio.toFixed(2)}:1`);

        expect(failing).toEqual([]);
      },
    );
  });
});
