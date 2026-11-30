import { describe, expect, it } from "bun:test";
import { DesignArtboardId } from "@scuttle/shared/ids";
import {
  applyUpdateStyles,
  applyWriteHtml,
  ensureNodeIds,
  getNodeInfo,
  summarizeTree,
} from "../../../src/services/design/designHtmlOps.ts";
import { htmlToJsx } from "../../../src/services/design/designJsx.ts";

const jsx = (html: string) => htmlToJsx(html, { format: "inline-styles", includeNodeIds: false });

const parsesAsJsx = (code: string): boolean => {
  new Bun.Transpiler({ loader: "tsx" }).transformSync(`const node = ${code};`);
  return true;
};

describe("inline style parsing", () => {
  const dataUrl = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'/>")`;
  const source = `<i style="background: ${dataUrl.replaceAll('"', "&quot;")}; color: red"></i>`;

  it("keeps a data URL that contains semicolons and colons in one declaration", () => {
    const { html, assignedIds } = ensureNodeIds(source);
    const info = getNodeInfo(html, DesignArtboardId.make("a"), assignedIds[0]!);
    expect(info?.inlineStyles).toEqual({ background: dataUrl, color: "red" });
  });

  it("removes a data URL declaration when its value is cleared", () => {
    const { html, assignedIds } = ensureNodeIds(source);
    const { html: cleared } = applyUpdateStyles(html, assignedIds, { background: "" });
    expect(cleared).toContain('style="color: red"');
  });

  it("keeps unquoted url() semicolons and quotes inside content strings", () => {
    const { html, assignedIds } = ensureNodeIds(
      `<i style="mask:url(data:image/png;base64,AA==);content:';'"></i>`,
    );
    const info = getNodeInfo(html, DesignArtboardId.make("a"), assignedIds[0]!);
    expect(info?.inlineStyles).toEqual({
      mask: "url(data:image/png;base64,AA==)",
      content: "';'",
    });
  });
});

describe("JSX export", () => {
  it("escapes braces and angle brackets in text so the code parses", () => {
    const code = jsx("<p>{dark} a > b</p>");
    expect(code).toContain('{"{"}dark{"}"} a &gt; b');
    expect(parsesAsJsx(code)).toBe(true);
  });

  it("emits parseable attributes when a value holds double quotes", () => {
    const code = jsx(`<p title='say "hi"' data-x="a&amp;amp;b">x</p>`);
    expect(code).toContain('title={"say \\"hi\\""}');
    expect(code).toContain('data-x="a&amp;amp;b"');
    expect(parsesAsJsx(code)).toBe(true);
  });

  it("emits style element contents as a string expression", () => {
    const code = jsx("<style>a{color:red}</style>");
    expect(code).toBe('<style>{"a{color:red}"}</style>');
  });

  it("keeps the spaces around inline elements in prose", () => {
    const code = jsx("<p>Pick a <b>due</b> date</p>");
    expect(code).toBe('<p>\n  Pick a{" "}\n  <b>\n    due\n  </b>\n  {" "}date\n</p>');
  });

  it("ignores source indentation between elements that hold no text of their own", () => {
    expect(jsx("<div>\n  <i>a</i>\n  <i>b</i>\n</div>")).not.toContain('{" "}');
  });
});

describe("tree summaries", () => {
  it("shows classes so unlabelled elements can be told apart", () => {
    expect(summarizeTree('<div class="day today">1</div>')).toContain("<div.day.today>");
  });

  it("returns the written nodes with their ids from a write", () => {
    const written = applyWriteHtml("<main></main>", {
      html: '<section data-name="Hero"><h1>Hi</h1></section>',
    });
    const lines = written.tree.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(`[${written.assignedIds[0]}] <section> "Hero"`);
    expect(lines[1]).toBe(`  [${written.assignedIds[1]}] <h1> ("Hi")`);
  });
});
