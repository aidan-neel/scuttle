import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import { pathToFileURL } from "node:url";
import type { PreviewConsoleEntry, PreviewNetworkError } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../../config.ts";
import type { CdpBrowserEngine } from "./CdpBrowserEngine.ts";
import { attachCdpDiagnostics } from "./previewDomHelpers.ts";

export const HTML_PREVIEW_MAX_HEIGHT = 8_000;
const MEASURE_VIEWPORT_HEIGHT = 100;
const MAX_HTML_BYTES = 5 * 1024 * 1024;
const HTML_FILE_EXTENSION = /\.html?$/i;
const HTML_DOCUMENT_START = /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html|head|body)[\s>]/i;

export type HtmlPreviewSource = { readonly html: string } | { readonly path: string };

export interface HtmlPreviewInput {
  readonly source: HtmlPreviewSource;
  readonly width: number;
  readonly colorScheme: "light" | "dark";
}

export interface HtmlPreviewResult {
  readonly png: string;
  readonly width: number;
  readonly contentHeight: number;
  readonly capturedHeight: number;
  readonly consoleErrors: ReadonlyArray<string>;
  readonly failedRequests: ReadonlyArray<string>;
}

export class HtmlPreviewError extends Schema.TaggedError<HtmlPreviewError>()("HtmlPreviewError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

const previewError = (detail: string) => new HtmlPreviewError({ detail });

const readHtmlFile = async (path: string): Promise<string> => {
  if (!NodePath.isAbsolute(path) || !HTML_FILE_EXTENSION.test(path)) {
    throw previewError(`"${path}" must be an absolute path to a .html or .htm file.`);
  }
  const stat = await NodeFS.stat(path).catch(() => null);
  if (!stat?.isFile()) throw previewError(`"${path}" is not a readable file.`);
  if (stat.size > MAX_HTML_BYTES) {
    throw previewError(`"${path}" is larger than ${MAX_HTML_BYTES / 1024 / 1024} MiB.`);
  }
  const html = await NodeFS.readFile(path, "utf8");
  if (!HTML_DOCUMENT_START.test(html)) {
    throw previewError(
      `"${path}" does not start like an HTML document (<!doctype html> or <html>).`,
    );
  }

  return html;
};

const measureHeight = "document.documentElement.scrollHeight";

const describeNetworkError = (error: PreviewNetworkError) =>
  `${error.method} ${error.url} → ${error.status} ${error.statusText}`.trim();

export const renderHtmlPreview = async (
  engine: Pick<CdpBrowserEngine, "newPage">,
  input: HtmlPreviewInput,
  outDir: string,
): Promise<HtmlPreviewResult> => {
  const filePath = "path" in input.source ? input.source.path : null;
  if (filePath !== null) await readHtmlFile(filePath);
  if ("html" in input.source && Buffer.byteLength(input.source.html) > MAX_HTML_BYTES) {
    throw previewError(`Inline HTML must be at most ${MAX_HTML_BYTES / 1024 / 1024} MiB.`);
  }

  const page = await engine.newPage({
    width: input.width,
    height: MEASURE_VIEWPORT_HEIGHT,
    colorScheme: input.colorScheme,
  });
  const consoleEntries: Array<PreviewConsoleEntry> = [];
  const networkErrors: Array<PreviewNetworkError> = [];
  const detach = attachCdpDiagnostics(page.cdp, consoleEntries, networkErrors, new Map(), () => {});
  try {
    if (filePath !== null) await page.navigate(pathToFileURL(filePath).href);
    else if ("html" in input.source) await page.setContent(input.source.html);

    const contentHeight = Math.max(1, await page.evaluate<number>(measureHeight));
    const capturedHeight = Math.min(contentHeight, HTML_PREVIEW_MAX_HEIGHT);
    await page.resize(input.width, capturedHeight, false);
    const bytes = await page.screenshot({
      clip: { x: 0, y: 0, width: input.width, height: capturedHeight },
      captureBeyondViewport: true,
    });

    await NodeFS.mkdir(outDir, { recursive: true });
    const png = NodePath.join(outDir, `${crypto.randomUUID()}.png`);
    await NodeFS.writeFile(png, bytes);

    return {
      png,
      width: input.width,
      contentHeight,
      capturedHeight,
      consoleErrors: consoleEntries.map((entry) => entry.text),
      failedRequests: networkErrors.map(describeNetworkError),
    };
  } finally {
    for (const off of detach) off();
    await page.close();
  }
};

export class HtmlPreviewService extends Context.Service<
  HtmlPreviewService,
  {
    readonly render: (
      input: HtmlPreviewInput,
    ) => Effect.Effect<HtmlPreviewResult, HtmlPreviewError>;
  }
>()("scuttle/server/HtmlPreviewService") {}

export const layer = (engine: CdpBrowserEngine) =>
  Layer.effect(
    HtmlPreviewService,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const outDir = NodePath.join(config.dataDir, "html-previews");

      const render = Effect.fn("HtmlPreviewService.render")((input: HtmlPreviewInput) =>
        Effect.tryPromise({
          try: () => renderHtmlPreview(engine, input, outDir),
          catch: (cause) =>
            cause instanceof HtmlPreviewError
              ? cause
              : previewError(
                  `The HTML preview failed: ${cause instanceof Error ? cause.message : String(cause)}. Check that Chromium is installed.`,
                ),
        }),
      );

      return HtmlPreviewService.of({ render });
    }),
  );
