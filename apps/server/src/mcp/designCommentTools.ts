import { readAgentIdForThread } from "../services/agent/agentWorkStore.ts";
import { readAgentById } from "../services/agent/agentStore.ts";
import type { Database } from "bun:sqlite";
import {
  CreateDesignArtboardInput,
  CreateDesignPageInput,
  type DesignArtboard,
  type DesignFile,
  DesignJsxFormat,
  DesignWriteMode,
  UpdateDesignArtboardInput,
  UpsertDesignTokensInput,
} from "@scuttle/contracts";
import {
  DesignArtboardId,
  DesignCommentId,
  DesignFileId,
  ProjectId,
  ThreadId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { DesignCanvasService, ScreenshotResult } from "../services/DesignCanvasService.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

export type DesignServiceShape = DesignCanvasService["Service"];

export const runDesignEffect = Effect.runPromise;

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

export const GuideArgs = Schema.Struct({ topic: Schema.optionalKey(Schema.String) });
export const ListFilesArgs = Schema.Struct({
  scope: Schema.optionalKey(Schema.Literals(["thread", "project"])),
  projectId: Schema.optionalKey(ProjectId),
});
export const CreateFileArgs = Schema.Struct({ name: NonEmpty });
export const OptionalFileIdArgs = Schema.Struct({ fileId: Schema.optionalKey(DesignFileId) });
export const CreatePageArgs = Schema.Struct({
  fileId: Schema.optionalKey(DesignFileId),
  ...CreateDesignPageInput.fields,
});
export const CreateTokensArgs = Schema.Struct({
  fileId: Schema.optionalKey(DesignFileId),
  ...UpsertDesignTokensInput.fields,
});
export const CreateArtboardArgs = Schema.Struct({
  fileId: Schema.optionalKey(DesignFileId),
  ...CreateDesignArtboardInput.fields,
});
const { html: _html, working: _working, ...artboardSettings } = UpdateDesignArtboardInput.fields;
export const UpdateArtboardArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  ...artboardSettings,
});
export const WriteHtmlArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  targetNodeId: Schema.optionalKey(NonEmpty),
  mode: Schema.optionalKey(DesignWriteMode),
  html: Schema.String,
  css: Schema.optionalKey(Schema.String),
});
export const UpdateStylesArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  nodeIds: Schema.Array(NonEmpty).check(Schema.isMinLength(1)),
  styles: Schema.Record(Schema.String, Schema.String),
});
export const SetTextArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  nodeId: NonEmpty,
  text: Schema.String,
});
export const TreeSummaryArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  maxDepth: Schema.optionalKey(Schema.Number),
});
export const NodeInfoArgs = Schema.Struct({ artboardId: DesignArtboardId, nodeId: NonEmpty });
export const NodeIdsArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  nodeIds: Schema.Array(NonEmpty).check(Schema.isMinLength(1)),
});
export const RenameNodesArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  updates: Schema.Array(Schema.Struct({ nodeId: NonEmpty, name: Schema.String })).check(
    Schema.isMinLength(1),
  ),
});
export const ScreenshotArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  nodeId: Schema.optionalKey(NonEmpty),
  scale: Schema.optionalKey(Schema.Number),
});
export const ExportArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  nodeId: Schema.optionalKey(NonEmpty),
  scale: Schema.optionalKey(Schema.Number),
  saveDir: Schema.optionalKey(NonEmpty),
});
export const GetJsxArgs = Schema.Struct({
  artboardId: DesignArtboardId,
  nodeId: Schema.optionalKey(NonEmpty),
  format: Schema.optionalKey(DesignJsxFormat),
  includeNodeIds: Schema.optionalKey(Schema.Boolean),
  componentName: Schema.optionalKey(NonEmpty),
});
export const FinishWorkingArgs = Schema.Struct({
  artboardIds: Schema.optionalKey(Schema.Array(DesignArtboardId)),
});

export const formatScreenshotMcpResult = (shot: ScreenshotResult) => ({
  artboardId: shot.artboardId,
  ...(shot.nodeId ? { nodeId: shot.nodeId } : {}),
  scale: shot.scale,
  width: shot.width,
  height: shot.height,
  mimeType: shot.mimeType,
  base64: shot.base64,
  dataUrl: `data:image/png;base64,${shot.base64}`,
});

const ListCommentsArgs = Schema.Struct({
  fileId: Schema.optionalKey(DesignFileId),
  includeResolved: Schema.optionalKey(Schema.Boolean),
});

const ResolveCommentArgs = Schema.Struct({
  commentId: DesignCommentId,
  resolved: Schema.optionalKey(Schema.Boolean),
});

const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  claude: "Claude",
  codex: "Codex",
  antigravity: "Gemini",
  gemini: "Gemini",
  opencode: "OpenCode",
  devin: "Devin",
  "mistral-vibe": "Mistral Vibe",
  cursor: "Grok Build",
};

export const mapProviderKindLabel = (raw?: string): string | undefined => {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (PROVIDER_LABELS[normalized]) return PROVIDER_LABELS[normalized];
  for (const [key, label] of Object.entries(PROVIDER_LABELS)) {
    if (normalized.startsWith(`${key}-`) || normalized.startsWith(`${key}_`)) return label;
  }
  return undefined;
};

export interface DesignMcpDispatchOptions {
  readonly resolveActorLabel?: (session: McpSessionContext) => string | undefined;
}

export const resolveActorLabel = (
  session: McpSessionContext,
  options?: DesignMcpDispatchOptions,
): string => {
  const custom = options?.resolveActorLabel?.(session)?.trim();
  if (custom) return custom;
  return mapProviderKindLabel(session.providerId) ?? "Agent";
};

const assertFileOwnership = (file: DesignFile, session: McpSessionContext): void => {
  if (file.projectId !== undefined && file.projectId !== session.projectId) {
    throw new Error(
      `Access denied: design file "${file.id}" belongs to project "${file.projectId}", not "${session.projectId}".`,
    );
  }
};

export const resolveOwnedFile = async (
  service: DesignServiceShape,
  session: McpSessionContext,
  requestedFileId?: DesignFileId,
): Promise<DesignFile> => {
  if (requestedFileId) {
    const file = await runDesignEffect(service.getFileById(requestedFileId));
    assertFileOwnership(file, session);
    return file;
  }
  const files = await runDesignEffect(
    service.listFiles({ threadId: ThreadId.make(session.threadId) }),
  );
  const owned = files.filter(
    (file) => file.projectId === undefined || file.projectId === session.projectId,
  );
  if (owned.length === 0) {
    throw new Error(
      `No design file found for thread "${session.threadId}". Call scuttle_design_create_file first.`,
    );
  }
  return owned[0]!;
};

export const requireOwnedArtboard = async (
  service: DesignServiceShape,
  session: McpSessionContext,
  artboardId: DesignArtboardId,
): Promise<DesignArtboard> => {
  const artboard = await runDesignEffect(service.getArtboard(artboardId));
  const file = await runDesignEffect(service.getFileById(artboard.fileId));
  assertFileOwnership(file, session);
  return artboard;
};

export const emitDesignPresence = async (
  service: DesignServiceShape,
  session: McpSessionContext,
  label: string,
  artboard: DesignArtboard,
  nodeId?: string,
): Promise<void> => {
  await runDesignEffect(
    service.setPresence({
      threadId: ThreadId.make(session.threadId),
      fileId: artboard.fileId,
      artboardId: artboard.id,
      ...(nodeId ? { nodeId } : {}),
      label,
    }),
  );
};

export const jsonStr = (minLength?: number) =>
  minLength !== undefined ? { type: "string", minLength } : { type: "string" };

export const jsonObj = (properties: Record<string, unknown>, required: ReadonlyArray<string>) => ({
  type: "object",
  properties,
  required,
});

export const jsonStrArr = (minItems = 1) => ({ type: "array", minItems, items: jsonStr(1) });

export const jsonTool = (
  name: string,
  title: string,
  description: string,
  properties: Record<string, unknown>,
  required: ReadonlyArray<string> = [],
): McpToolDefinition => ({
  name,
  title,
  description,
  inputSchema: jsonObj(properties, required),
});

export const ownedArtboardRunner =
  (args: Record<string, unknown>, session: McpSessionContext, service: DesignServiceShape) =>
  async <A, R>(
    schema: Schema.Decoder<A & { readonly artboardId: DesignArtboardId }>,
    fn: (parsed: A & { readonly artboardId: DesignArtboardId }) => Promise<R>,
  ): Promise<R> => {
    const parsed = Schema.decodeUnknownSync(schema)(args);
    await requireOwnedArtboard(service, session, parsed.artboardId);
    return await fn(parsed);
  };

export const DESIGN_COMMENT_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_design_list_comments",
    title: "List Canvas Comments",
    description:
      "List user feedback comment pins on a design file (open comments only by default; defaults to the current thread's newest file when fileId is omitted).",
    inputSchema: {
      type: "object",
      properties: {
        fileId: { type: "string", minLength: 1 },
        includeResolved: { type: "boolean", default: false },
      },
      required: [],
    },
  },
  {
    name: "scuttle_design_resolve_comment",
    title: "Resolve Canvas Comment",
    description: "Mark a design canvas comment pin as resolved (or reopen it with resolved=false).",
    inputSchema: {
      type: "object",
      properties: {
        commentId: { type: "string", minLength: 1 },
        resolved: { type: "boolean", default: true },
      },
      required: ["commentId"],
    },
  },
];

export const DESIGN_COMMENT_TOOL_SET = new Set(DESIGN_COMMENT_MCP_TOOLS.map((t) => t.name));

export const dispatchDesignCommentMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  service: DesignServiceShape,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_design_list_comments": {
      const parsed = Schema.decodeUnknownSync(ListCommentsArgs)(args);
      const file = await resolveOwnedFile(service, session, parsed.fileId);
      return await runDesignEffect(
        service.listComments(file.id, { includeResolved: parsed.includeResolved ?? false }),
      );
    }
    case "scuttle_design_resolve_comment": {
      const parsed = Schema.decodeUnknownSync(ResolveCommentArgs)(args);
      const existing = await runDesignEffect(service.getComment(parsed.commentId));
      const file = await runDesignEffect(service.getFileById(existing.fileId));
      assertFileOwnership(file, session);
      return await runDesignEffect(
        service.updateComment(parsed.commentId, { resolved: parsed.resolved ?? true }),
      );
    }
    default:
      throw new Error(`Unknown design comment MCP tool: ${name}`);
  }
};

export const resolveDesignActorLabel = (
  db: Database,
  session: McpSessionContext,
): string | undefined => {
  const agentId = session.agentId ?? readAgentIdForThread(db, session.threadId) ?? undefined;
  if (agentId) {
    const agent = readAgentById(db, agentId);
    if (agent?.name) return agent.name;
  }
  if (!session.providerId) return undefined;
  try {
    const row = db
      .query<{ readonly kind: string; readonly name: string }, [string]>(
        "SELECT kind, name FROM provider_configs WHERE id = ? LIMIT 1",
      )
      .get(session.providerId);
    if (row) return mapProviderKindLabel(row.kind) ?? row.name;
  } catch {
    // Minimal test databases may omit provider_configs.
  }
  return undefined;
};
