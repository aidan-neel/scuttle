import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownView } from "../../../src/components/thread/MarkdownView.tsx";

const headingsOf = (html: string) =>
  [...html.matchAll(/<(h[1-6])\b[^>]*>(.*?)<\/\1>/g)].map(([, tag, text]) => `${tag} ${text}`);

describe("MarkdownView headings", () => {
  test("each Markdown heading renders as a heading element two levels below the page", () => {
    const html = renderToStaticMarkup(
      <MarkdownView content={"# One\n\n## Two\n\n### Three\n\n#### Four\n\nBody text."} />,
    );

    expect(headingsOf(html)).toEqual(["h3 One", "h4 Two", "h5 Three", "h6 Four"]);
  });

  test("headings deeper than four levels clamp to h6", () => {
    const html = renderToStaticMarkup(<MarkdownView content={"##### Five\n\n###### Six"} />);

    expect(headingsOf(html)).toEqual(["h6 Five", "h6 Six"]);
  });
});
