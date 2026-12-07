import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  HTML_PREVIEW_MAX_HEIGHT,
  type HtmlPreviewService,
} from "../services/browser/htmlPreview.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const DEFAULT_WIDTH = 800;

const HtmlPreviewArgs = Schema.Struct({
  html: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  path: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  width: Schema.optionalKey(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(320),
      Schema.isLessThanOrEqualTo(2_000),
    ),
  ),
  appearance: Schema.optionalKey(Schema.Literals(["light", "dark"])),
});

export const HTML_PREVIEW_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_html_preview",
    title: "Preview HTML",
    description: `Render inline \`html\` or an absolute \`path\` to an .html file in headless Chromium and return the PNG screenshot path, the content height, and any console errors and failed requests. Use it to check a chart, page, or report before you show it. Pass exactly one of html or path. Height grows to fit the content, captured up to ${HTML_PREVIEW_MAX_HEIGHT}px; avoid vh units, which grow with the frame. Read the PNG to see the result.`,
    inputSchema: {
      type: "object",
      properties: {
        html: { type: "string", description: "A full HTML document or fragment." },
        path: { type: "string", description: "Absolute path to a .html or .htm file." },
        width: { type: "integer", minimum: 320, maximum: 2_000, default: DEFAULT_WIDTH },
        appearance: { type: "string", enum: ["light", "dark"], default: "light" },
      },
      required: [],
    },
  },
];

export const HTML_PREVIEW_MCP_TOOL_NAMES = HTML_PREVIEW_MCP_TOOLS.map((tool) => tool.name);

export const dispatchHtmlPreviewMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  previews: HtmlPreviewService["Service"],
): Promise<unknown> => {
  if (name !== "scuttle_html_preview") throw new Error(`Unknown HTML preview tool: ${name}`);

  const input = Schema.decodeUnknownSync(HtmlPreviewArgs)(args);
  if ((input.html === undefined) === (input.path === undefined)) {
    throw new Error("Pass exactly one of `html` or `path`.");
  }
  const source = input.html !== undefined ? { html: input.html } : { path: input.path! };
  const result = await Effect.runPromise(
    previews.render({
      source,
      width: input.width ?? DEFAULT_WIDTH,
      colorScheme: input.appearance ?? "light",
    }),
  );

  return { ...result, truncated: result.capturedHeight < result.contentHeight };
};
