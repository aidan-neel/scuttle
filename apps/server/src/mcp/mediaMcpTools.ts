import * as NodePath from "node:path";
import type { AssistantAttachment } from "@scuttle/contracts";
import { formatMarkdownImage } from "@scuttle/shared/markdownTokens";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as AttachmentService from "../services/AttachmentService.ts";
import { readLocalImage } from "../services/localImage.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const CAPTION_LIMIT = 300;
const NAME_LIMIT = 200;

const SendImageArgs = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1)),
  caption: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(CAPTION_LIMIT))),
  name: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(NAME_LIMIT))),
});

export const MEDIA_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_send_image",
    title: "Send Image",
    description:
      "Show the user an image file (PNG, JPEG, GIF, or WebP up to 20 MB), such as a screenshot. Scuttle stores its own copy, so the file can be deleted afterwards, and shows it under this reply. To place it inside the reply instead, paste the returned `markdown`; it then shows only there. Put two or more next to each other to show them as a grid.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          minLength: 1,
          description: "Image path, absolute or relative to this thread's working directory.",
        },
        caption: {
          type: "string",
          maxLength: CAPTION_LIMIT,
          description: "Short caption shown under the image.",
        },
        name: {
          type: "string",
          maxLength: NAME_LIMIT,
          description: "Display name. Defaults to the file name.",
        },
      },
      required: ["path"],
    },
  },
];

export const MEDIA_MCP_TOOL_NAMES = MEDIA_MCP_TOOLS.map((tool) => tool.name);

interface MediaMcpServices {
  readonly threadCwd: (threadId: string) => string;
  readonly saveUpload: AttachmentService.AttachmentService["Service"]["saveUpload"];
  /** Returns false when the thread has no running turn to show the image on. */
  readonly attachToRunningTurn: (
    threadId: string,
    attachment: AssistantAttachment,
  ) => Promise<boolean>;
}

const sendImage = async (
  args: Record<string, unknown>,
  session: McpSessionContext,
  services: MediaMcpServices,
) => {
  const input = Schema.decodeUnknownSync(SendImageArgs)(args);
  const path = NodePath.resolve(services.threadCwd(session.threadId), input.path);
  const caption = input.caption?.trim() ?? "";
  const uploaded = await Effect.runPromise(
    readLocalImage(path).pipe(
      Effect.flatMap((image) =>
        services.saveUpload({ ...image, name: input.name?.trim() || image.name }),
      ),
    ),
  );
  const { id, name, mimeType, sizeBytes, url } = uploaded;
  const captionField = caption.length > 0 ? { caption } : {};
  const attached = await services.attachToRunningTurn(session.threadId, {
    id,
    name,
    mimeType,
    sizeBytes,
    ...captionField,
  });
  return {
    id,
    name,
    mimeType,
    sizeBytes,
    url,
    ...captionField,
    markdown: formatMarkdownImage(caption || name, url),
    note: attached
      ? "The image is attached to this reply. Paste `markdown` only to place it inline."
      : "The image is stored, but no turn is running to attach it to. Paste `markdown` to show it.",
  };
};

export const dispatchMediaMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  services: MediaMcpServices,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_send_image":
      return await sendImage(args, session, services);
    default:
      throw new Error(`Unknown media MCP tool: ${name}`);
  }
};
