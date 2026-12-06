import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownView } from "../../../src/components/thread/MarkdownView.tsx";

const themesCss = await Bun.file(new URL("../../../src/themes.css", import.meta.url)).text();

const blockBody = (selector: string) => {
  const start = themesCss.indexOf(`${selector} {`);
  return themesCss.slice(start, themesCss.indexOf("}", start));
};

describe("MarkdownView inline code", () => {
  test("renders inline code as a 5px mono pill on the theme's tint", () => {
    const html = renderToStaticMarkup(<MarkdownView content="Run `bun run check` first." />);
    const pill = html.match(/<code class="([^"]*)">bun run check<\/code>/)?.[1] ?? "";

    expect(pill).toContain("rounded-[5px]");
    expect(pill).toContain("bg-(--code-pill-bg)");
    expect(pill).toContain("px-1.5");
    expect(pill).toContain("py-px");
    expect(pill).toContain("font-mono");
  });

  test("leaves fenced code blocks out of the pill", () => {
    const html = renderToStaticMarkup(<MarkdownView content={"```ts\nconst a = 1;\n```"} />);

    expect(html).toContain("const a = 1;");
    expect(html).not.toContain("bg-(--code-pill-bg)");
  });

  test("tints the pill white on dark themes and black on light ones", () => {
    expect(blockBody(":root")).toContain("--code-pill-bg: rgb(255 255 255 / 8%);");
    expect(blockBody('html[data-appearance="light"]')).toContain(
      "--code-pill-bg: rgb(0 0 0 / 6%);",
    );
  });
});
