import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { dispatchHtmlPreviewMcpTool } from "../../src/mcp/htmlPreviewMcpTools.ts";
import { CdpBrowserEngine } from "../../src/services/browser/CdpBrowserEngine.ts";
import {
  HtmlPreviewError,
  type HtmlPreviewService,
  renderHtmlPreview,
} from "../../src/services/browser/htmlPreview.ts";
import { CHROMIUM_TEST_TIMEOUT_MS } from "../support/chromium.ts";
import { removeDir } from "../support/removeDir.ts";

const PAGE = `<!doctype html>
<html>
  <body style="margin:0">
    <div style="height:1400px;background:linear-gradient(#0a7,#07a)">Chart</div>
    <script>console.error("chart failed to load data");</script>
  </body>
</html>`;

let engine: CdpBrowserEngine;
let root: string;
let previews: HtmlPreviewService["Service"];

beforeAll(() => {
  engine = new CdpBrowserEngine();
  root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-html-preview-"));
  const outDir = NodePath.join(root, "out");
  previews = {
    render: (input) =>
      Effect.tryPromise({
        try: () => renderHtmlPreview(engine, input, outDir),
        catch: (cause) =>
          cause instanceof HtmlPreviewError
            ? cause
            : new HtmlPreviewError({ detail: String(cause) }),
      }),
  };
});

afterAll(async () => {
  await engine.dispose();
  removeDir(root);
});

const pngSize = (bytes: Buffer) => ({
  width: bytes.readUInt32BE(16),
  height: bytes.readUInt32BE(20),
});

describe("scuttle_html_preview", () => {
  it(
    "renders inline HTML to a PNG sized to the content and reports console errors",
    async () => {
      const result = (await dispatchHtmlPreviewMcpTool(
        "scuttle_html_preview",
        { html: PAGE, width: 640 },
        previews,
      )) as {
        png: string;
        contentHeight: number;
        capturedHeight: number;
        consoleErrors: ReadonlyArray<string>;
        truncated: boolean;
      };

      expect(result.contentHeight).toBe(1400);
      expect(result.capturedHeight).toBe(1400);
      expect(result.truncated).toBe(false);
      expect(result.consoleErrors).toContain("chart failed to load data");
      expect(pngSize(NodeFS.readFileSync(result.png))).toEqual({ width: 640, height: 1400 });
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );

  it(
    "renders an HTML file from an absolute path",
    async () => {
      const file = NodePath.join(root, "report.html");
      NodeFS.writeFileSync(file, PAGE.replace("1400px", "300px"));
      const result = (await dispatchHtmlPreviewMcpTool(
        "scuttle_html_preview",
        { path: file, appearance: "dark" },
        previews,
      )) as { contentHeight: number; width: number };

      expect(result).toMatchObject({ contentHeight: 300, width: 800 });
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );

  it("rejects files that are not HTML documents and ambiguous input", async () => {
    const secretFile = NodePath.join(root, "notes.html");
    NodeFS.writeFileSync(secretFile, "API_KEY=abc\n");

    await expect(
      dispatchHtmlPreviewMcpTool("scuttle_html_preview", { path: secretFile }, previews),
    ).rejects.toThrow(/does not start like an HTML document/);
    await expect(
      dispatchHtmlPreviewMcpTool("scuttle_html_preview", { path: "relative.html" }, previews),
    ).rejects.toThrow(/absolute path/);
    await expect(
      dispatchHtmlPreviewMcpTool(
        "scuttle_html_preview",
        { html: PAGE, path: secretFile },
        previews,
      ),
    ).rejects.toThrow(/exactly one/);
  });
});
