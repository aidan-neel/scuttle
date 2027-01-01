import { describe, expect, test } from "bun:test";
import Color from "colorjs.io";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CaptainListRow,
  DockShell,
  KeyCap,
  MeterBar,
  meterTone,
  NeedsYouDiamond,
  PrChip,
  resolveRowTrailing,
  SectionHeader,
  SheetFrame,
  WorkingDots,
} from "../src/components/captains/primitives/index.ts";

const stylesheet = (name: string) => Bun.file(new URL(`../src/${name}`, import.meta.url)).text();
const indexCss = await stylesheet("index.css");
const themesCss = await stylesheet("themes.css");
const captainsCss = await stylesheet("captains.css");

const block = (css: string, selector: string) => {
  const start = css.search(new RegExp(`^${RegExp.escape(selector)} \\{`, "m"));
  if (start === -1) throw new Error(`No ${selector} block.`);

  return [...css.slice(start, css.indexOf("}", start)).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(
    ([, name = "", value = ""]) => [name, value.trim()] as const,
  );
};

const LIGHT = 'html[data-appearance="light"]';
const dark = new Map([
  ...block(indexCss, "@theme"),
  ...block(indexCss, ":root"),
  ...block(captainsCss, "@theme"),
]);
const light = new Map([
  ...dark,
  ...block(themesCss, LIGHT),
  ...block(themesCss, 'html[data-theme="daylight"]'),
  ...block(captainsCss, LIGHT),
]);

const colorOf = (tokens: ReadonlyMap<string, string>, name: string): Color => {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`No ${name} token.`);
  const reference = /^var\((--[\w-]+)\)$/.exec(value)?.[1];

  return reference === undefined ? new Color(value) : colorOf(tokens, reference);
};

const over = (layer: Color, base: Color): Color => {
  const alpha = layer.alpha;
  const top = layer.to("srgb").coords;
  const bottom = base.to("srgb").coords;
  const mix = (index: 0 | 1 | 2) => (top[index] ?? 0) * alpha + (bottom[index] ?? 0) * (1 - alpha);

  return new Color("srgb", [mix(0), mix(1), mix(2)]);
};

const contrast = (tokens: ReadonlyMap<string, string>, text: string, layers: readonly string[]) => {
  const [base = "", ...rest] = layers;
  const surface = rest.reduce(
    (below, layer) => over(colorOf(tokens, layer), below),
    colorOf(tokens, base),
  );

  return colorOf(tokens, text).contrast(surface, "WCAG21");
};

describe.each([
  ["dark", dark],
  ["light", light],
] as const)("%s contrast", (_, tokens) => {
  test.each([
    ["key cap", "--color-fg-secondary", ["--color-composer", "--wash-strong"]],
    ["needs you badge", "--color-attention", ["--color-selected", "--color-attention-wash"]],
    ["needs you pill", "--color-attention", ["--color-canvas", "--color-attention-wash"]],
    ["dock title", "--color-attention", ["--color-panel"]],
    ["row meta", "--color-fg-faint", ["--color-chrome", "--wash"]],
    ["pull request number", "--color-fg", ["--color-bubble", "--wash-strong"]],
    ["destructive label", "--color-danger", ["--color-canvas", "--color-danger-wash"]],
    ["primary label", "--color-on-primary", ["--color-primary"]],
    ["primary label on hover", "--color-on-primary", ["--fill-primary-hover-top"]],
    ["secondary label", "--color-fg", ["--color-canvas", "--fill-raised-top"]],
  ] as const)("%s meets 4.5:1", (_name, text, layers) => {
    expect(contrast(tokens, text, layers)).toBeGreaterThanOrEqual(4.5);
  });

  test.each([
    ["open", "--color-success"],
    ["merged", "--color-merged"],
    ["draft", "--color-fg-faint"],
    ["closed", "--color-danger"],
  ] as const)("the %s pull request icon meets 3:1", (_name, tone) => {
    expect(contrast(tokens, tone, ["--color-bubble", "--wash-strong"])).toBeGreaterThanOrEqual(3);
  });

  test.each(["--color-fg-secondary", "--color-priority-high", "--color-danger"])(
    "the %s meter fill meets 3:1 on its track",
    (fill) => {
      expect(contrast(tokens, fill, ["--color-canvas", "--color-track"])).toBeGreaterThanOrEqual(3);
    },
  );
});

describe("marks", () => {
  test("are decorative until they get a label", () => {
    expect(renderToStaticMarkup(<NeedsYouDiamond />)).toContain('aria-hidden="true"');
    expect(renderToStaticMarkup(<WorkingDots />)).toContain('aria-hidden="true"');

    const diamond = renderToStaticMarkup(<NeedsYouDiamond size={8} label="Needs you" />);
    expect(diamond).toContain('role="img" aria-label="Needs you"');
    expect(diamond).toMatch(/class="[^"]*\bsize-2"/);
    expect(renderToStaticMarkup(<WorkingDots label="Working" />)).toContain(
      'role="img" aria-label="Working"',
    );
  });

  test("working dots stay neutral and open on the still frame", () => {
    const html = renderToStaticMarkup(<WorkingDots />);
    const opacities = [...html.matchAll(/opacity="([\d.]+)"/g)].map((match) => Number(match[1]));
    expect(opacities).toHaveLength(27);
    expect(opacities.slice(0, 9)).toEqual([0.95, 0.55, 0.25, 0.7, 1, 0.5, 0.25, 0.75, 0.95]);
    expect(html).toContain("text-fg-muted");
    expect(html).not.toMatch(/attention|primary/);
  });

  test("working dots step at most four times a second and hold still for reduced motion", () => {
    const [, duration = "", steps = ""] =
      /animation: working-dots (\d+)ms steps\((\d+)\)/.exec(captainsCss) ?? [];
    expect(Number(steps) / (Number(duration) / 1000)).toBeLessThanOrEqual(4);
    expect(captainsCss).toMatch(
      /prefers-reduced-motion: reduce\) \{\s*\.working-dots > svg \{\s*animation: none;/,
    );
  });
});

describe("KeyCap", () => {
  test("is a kbd that brightens when its option is selected", () => {
    const html = renderToStaticMarkup(<KeyCap>1</KeyCap>);
    expect(html).toStartWith("<kbd");
    expect(html).toContain("text-micro");
    expect(html).toContain("text-fg-secondary");
    expect(renderToStaticMarkup(<KeyCap selected>1</KeyCap>)).not.toContain("text-fg-secondary");
  });
});

describe("PrChip", () => {
  test.each([
    ["open", "Open pull request", "text-success"],
    ["merged", "Merged pull request", "text-merged"],
    ["draft", "Draft pull request", "text-fg-faint"],
    ["closed", "Closed pull request", "text-danger"],
  ] as const)("names the %s state beside the number", (state, label, tone) => {
    const html = renderToStaticMarkup(<PrChip number={412} state={state} />);
    expect(html).toStartWith("<span");
    expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain(tone);
    expect(html).toContain("#412");
  });

  test("becomes a link when it has somewhere to go", () => {
    const html = renderToStaticMarkup(<PrChip number={9} state="open" href="/pulls/9" />);
    expect(html).toStartWith('<a href="/pulls/9"');
    expect(html).toContain("focus-visible:shadow-focus");
  });
});

describe("MeterBar", () => {
  test.each([
    [0, "normal"],
    [79.9, "normal"],
    [80, "high"],
    [94.9, "high"],
    [95, "danger"],
    [100, "danger"],
  ] as const)("%d%% is %s", (percent, tone) => {
    expect(meterTone(percent)).toBe(tone);
  });

  test("exposes its value to assistive tech", () => {
    const html = renderToStaticMarkup(<MeterBar label="Claude" percent={62} />);
    expect(html).toContain('role="meter" aria-label="Claude"');
    expect(html).toContain('aria-valuenow="62" aria-valuetext="62% used"');
    expect(html).toContain("translateX(-38%)");
  });

  test.each([
    [140, 100],
    [-5, 0],
    [Number.NaN, 0],
  ])("clamps %d to %d", (percent, value) => {
    expect(renderToStaticMarkup(<MeterBar label="Codex" percent={percent} />)).toContain(
      `aria-valuenow="${value}"`,
    );
  });
});

describe("surfaces", () => {
  test("the dock nests its composer inside the shell", () => {
    const html = renderToStaticMarkup(
      <DockShell label="Needs you" composer={<textarea />}>
        <p>Question</p>
      </DockShell>,
    );
    expect(html).toContain('aria-label="Needs you"');
    expect(html).toContain("rounded-dock border border-edge bg-panel p-1.5");
    expect(html).toContain('<div class="rounded-composer bg-composer"><textarea>');
    expect(renderToStaticMarkup(<DockShell label="Steering" />)).not.toContain("bg-composer");
  });

  test("a sheet clips to the canvas corner and takes layout from its parent", () => {
    const html = renderToStaticMarkup(<SheetFrame aria-label="Chat" className="flex-1" />);
    expect(html).toContain('aria-label="Chat"');
    expect(html).toContain("overflow-hidden rounded-canvas border border-line bg-canvas flex-1");
  });
});

describe("lists", () => {
  test("the trailing slot shows one signal, most urgent first", () => {
    const all = { needsYou: 2, working: true, brand: "claude", count: 4 } as const;
    expect(resolveRowTrailing(all)).toEqual({ kind: "needs-you", count: 2 });
    expect(resolveRowTrailing({ ...all, needsYou: 0 })).toEqual({ kind: "working" });
    expect(resolveRowTrailing({ brand: "claude", count: 4 })).toEqual({
      kind: "brand",
      brand: "claude",
    });
    expect(resolveRowTrailing({ count: 0 })).toEqual({ kind: "count", count: 0 });
    expect(resolveRowTrailing({})).toEqual({ kind: "none" });
  });

  test("a row is a button that marks the current item", () => {
    const html = renderToStaticMarkup(
      <CaptainListRow
        name="Rook"
        glyph={null}
        density="sidebar"
        selected
        signals={{ needsYou: 12, working: true }}
      />,
    );
    expect(html).toStartWith('<button type="button"');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain("h-7");
    expect(html).toContain("bg-selected");
    expect(html).toContain("need you");
    expect(html).not.toContain("working-dots");
  });

  test("a row can render as a link and defaults to the taller list height", () => {
    const html = renderToStaticMarkup(
      <CaptainListRow
        name="Billing"
        glyph={null}
        meta="2h"
        nested
        render={<a href="/folders/billing" />}
      />,
    );
    expect(html).toStartWith("<a ");
    expect(html).toContain('href="/folders/billing"');
    expect(html).toContain("h-[1.875rem]");
    expect(html).toContain("pl-7");
    expect(html).not.toContain("aria-current");
  });

  test("a section header names its add button", () => {
    const html = renderToStaticMarkup(
      <SectionHeader
        id="captains"
        title="Captains"
        action={{ label: "New captain", onClick: () => undefined }}
      />,
    );
    expect(html).toMatch(/<h2 id="captains"[^>]*>Captains<\/h2>/);
    expect(html).toContain('aria-label="New captain"');
    expect(renderToStaticMarkup(<SectionHeader title="Pinned" />)).not.toContain("<button");
  });
});
