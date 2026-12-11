import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SCUTTLE_MARK_PATH, ScuttleLogo } from "../../../src/components/ui/ScuttleLogo.tsx";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const markup = renderToStaticMarkup(<ScuttleLogo className="text-fg" />);

describe("ScuttleLogo", () => {
  test("draws the Paper squircle mark in a 120-unit viewBox filled with the theme foreground", () => {
    expect(markup).toContain('viewBox="0 0 120 120"');
    expect(markup).toContain(`d="${SCUTTLE_MARK_PATH}"`);
    expect(markup).toContain("fill:var(--color-fg)");
  });

  test("draws two tilted eyes filled with the brand eye token", () => {
    expect(markup).toContain('transform="translate(55 47)"');
    expect(markup).toContain("fill:var(--brand-mark-eye)");
    expect(markup).toContain('transform="translate(-0.15 1.74) rotate(10)"');
    expect(markup).toContain('transform="translate(0.15 -1.74) rotate(10)"');
    expect(markup.match(/<rect /g)).toHaveLength(2);
  });

  test("sets the wordmark in Inter at weight 500, 16/20, -0.02em, whatever the UI font", () => {
    expect(markup).toMatch(/<span[^>]*font-brand[^>]*>scuttle<\/span>/);
    expect(read("../../../src/index.css")).toContain('--font-brand: "Inter Variable", "Inter"');
    for (const name of [
      "font-[500]",
      "text-[1em]",
      "leading-[1.25em]",
      "tracking-[-0.02em]",
      "size-[1.5em]",
    ]) {
      expect(markup).toContain(name);
    }
    expect(markup).toContain("text-base");
    expect(markup).toContain('role="img" aria-label="Scuttle"');
  });

  test("shows only the mark, still labelled Scuttle, when the wordmark is off", () => {
    const mark = renderToStaticMarkup(<ScuttleLogo className="text-fg" wordmark={false} />);

    expect(mark).toContain('role="img" aria-label="Scuttle"');
    expect(mark).toContain(`d="${SCUTTLE_MARK_PATH}"`);
    expect(mark).not.toContain(">scuttle</span>");
  });

  test("scales from its font size so the Home hero only sets text size", () => {
    const hero = renderToStaticMarkup(<ScuttleLogo className="text-[1.75rem] text-fg" />);

    expect(hero).toContain("text-[1.75rem]");
    expect(hero).not.toContain("text-base");
  });

  test("uses dark eyes on dark themes and white eyes on light themes", () => {
    expect(read("../../../src/index.css")).toContain("--brand-mark-eye: var(--color-chrome);");
    const light = read("../../../src/themes.css").match(
      /html\[data-appearance="light"\] \{[^}]*\}/,
    )?.[0];
    expect(light).toContain("--brand-mark-eye: #ffffff;");
  });

  test("ships the same mark as the favicon", () => {
    const favicon = read("../../../public/favicon.svg");

    expect(favicon).toContain(SCUTTLE_MARK_PATH);
    expect(favicon).toContain("prefers-color-scheme: light");
  });
});
