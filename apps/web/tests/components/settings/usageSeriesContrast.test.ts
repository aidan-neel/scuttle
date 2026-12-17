import { describe, expect, test } from "bun:test";
import Color from "colorjs.io";

const WCAG_NON_TEXT = 3;
const WCAG_TEXT = 4.5;

const readStylesheet = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const themesCss = await readStylesheet("../../../src/themes.css");
const indexCss = await readStylesheet("../../../src/index.css");
const chartSource = await readStylesheet("../../../src/components/settings/usage/UsageChart.tsx");

const blockBody = (css: string, selector: string) => {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`No ${selector} block in the stylesheet.`);
  return css.slice(start, css.indexOf("}", start));
};

const tokensIn = (body: string) =>
  new Map(
    [...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]),
  );

const tokenAcross = (css: string, name: string) => {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(css);
  if (match === null) throw new Error(`No --${name} token in the stylesheet.`);
  return match[1]!.trim();
};

const daylight = tokensIn(blockBody(themesCss, 'html[data-theme="daylight"]'));
const daylightPanel = daylight.get("color-panel")!;
const lightSeries = [...tokensIn(blockBody(themesCss, 'html[data-appearance="light"]')).entries()]
  .filter(([name]) => name.startsWith("usage-"))
  .map(([name, value]) => [name, value] as const);

describe("usage chart series on Daylight", () => {
  test("defines every series in the light appearance block", () => {
    expect(lightSeries.map(([name]) => name)).toEqual([
      "usage-claude",
      "usage-antigravity",
      "usage-codex",
      "usage-opencode",
      "usage-copilot",
      "usage-muse",
      "usage-devin",
      "usage-mistral-vibe",
      "usage-cursor",
      "usage-token-input",
      "usage-token-cache-read",
      "usage-token-cache-write",
      "usage-token-output",
    ]);
  });

  test.each(lightSeries)("%s reaches 3:1 against the Daylight card", (_name, value) => {
    expect(Color.contrast(value, daylightPanel, "WCAG21")).toBeGreaterThanOrEqual(WCAG_NON_TEXT);
  });
});

describe("Obsidian and Daylight blue badges", () => {
  const badgeText = (panel: string, primary: string, input: string) => {
    const badge = new Color(panel).mix(new Color(primary), 0.12, { space: "srgb" });
    return Color.contrast(input, badge, "WCAG21");
  };

  test("Obsidian badge text reaches 4.5:1 on the tinted badge surface", () => {
    const obsidianPanel = tokenAcross(indexCss, "color-panel");
    const obsidianPrimary = tokenAcross(indexCss, "color-primary");
    const obsidianInput = tokenAcross(indexCss, "color-input");

    expect(badgeText(obsidianPanel, obsidianPrimary, obsidianInput)).toBeGreaterThanOrEqual(
      WCAG_TEXT,
    );
  });

  test("Daylight badge text still reaches 4.5:1 on the tinted badge surface", () => {
    const primary = daylight.get("color-primary")!;
    const input = daylight.get("color-input")!;

    expect(badgeText(daylightPanel, primary, input)).toBeGreaterThanOrEqual(WCAG_TEXT);
  });
});

describe("usage chart gridlines", () => {
  const rootTokens = tokensIn(blockBody(themesCss, ":root"));
  const lightTokens = tokensIn(blockBody(themesCss, 'html[data-appearance="light"]'));
  const GRID_TOKENS = ["chart-grid", "chart-grid-base", "chart-crosshair"] as const;

  const onSurface = (value: string, surface: string) => {
    const ink = new Color(value);
    const opaque = ink.clone();
    opaque.alpha = 1;

    return Color.mix(surface, opaque, Number(ink.alpha), { space: "srgb", outputSpace: "srgb" });
  };

  test("strokes come from theme tokens through style, not hard-coded white attributes", () => {
    expect(chartSource).not.toMatch(/stroke="rgb\(255 255 255/);
    for (const name of GRID_TOKENS) expect(chartSource).toContain(`"var(--${name})"`);
  });

  test("Obsidian keeps its faint white gridlines", () => {
    expect(GRID_TOKENS.map((name) => rootTokens.get(name))).toEqual([
      "rgb(255 255 255 / 5%)",
      "rgb(255 255 255 / 11%)",
      "rgb(255 255 255 / 22%)",
    ]);
  });

  test.each(GRID_TOKENS)("%s stays visible but subtle on the Daylight card", (name) => {
    const value = lightTokens.get(name);
    if (value === undefined) throw new Error(`No --${name} token in the light appearance block.`);
    const ratio = Color.contrast(onSurface(value, daylightPanel), daylightPanel, "WCAG21");

    expect(ratio).toBeGreaterThanOrEqual(1.1);
    expect(ratio).toBeLessThan(WCAG_NON_TEXT);
  });
});
