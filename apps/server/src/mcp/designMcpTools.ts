import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  CreateArtboardArgs,
  CreateFileArgs,
  CreatePageArgs,
  CreateTokensArgs,
  DESIGN_COMMENT_MCP_TOOLS,
  DESIGN_COMMENT_TOOL_SET,
  type DesignMcpDispatchOptions,
  type DesignServiceShape,
  dispatchDesignCommentMcpTool,
  emitDesignPresence,
  ExportArgs,
  FinishWorkingArgs,
  formatScreenshotMcpResult,
  GetJsxArgs,
  GuideArgs,
  jsonObj as obj,
  jsonStr as str,
  jsonStrArr as strArr,
  jsonTool as tool,
  ListFilesArgs,
  NodeIdsArgs,
  NodeInfoArgs,
  OptionalFileIdArgs,
  RenameNodesArgs,
  requireOwnedArtboard,
  resolveActorLabel,
  resolveOwnedFile,
  runDesignEffect as run,
  runOwnedArtboard,
  ScreenshotArgs,
  SetTextArgs,
  TreeSummaryArgs,
  UpdateStylesArgs,
  WriteHtmlArgs,
} from "./designCommentTools.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const s = str();

export const DESIGN_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  tool(
    "scuttle_design_get_guide",
    "Get Design Canvas Guide",
    "Read Scuttle Design Canvas instructions and conventions (topics: 'workflow', 'mobile-status-bar').",
    { topic: s },
  ),
  tool(
    "scuttle_design_list_files",
    "List Design Files",
    "List Scuttle design files for the current thread by default, or across the current project with scope='project'.",
    { scope: { type: "string", enum: ["thread", "project"], default: "thread" }, projectId: s },
  ),
  tool(
    "scuttle_design_create_file",
    "Create Design File",
    "Create a new Scuttle design file bound to the current thread (auto-opens the live Design canvas pane beside the conversation). Use this whenever the user asks to design, mock up, prototype, or sketch UI.",
    { name: str(1) },
    ["name"],
  ),
  tool(
    "scuttle_design_get_basic_info",
    "Get Design File Info",
    "Read a design file's pages, design tokens, artboard metadata, openCommentCount, and selection (defaults to the thread's newest file if fileId is omitted).",
    { fileId: str(1) },
  ),
  tool(
    "scuttle_design_create_page",
    "Create Design Page",
    "Add a new page to a design file (defaults to the thread's newest file if fileId is omitted).",
    { fileId: str(1), name: str(1) },
    ["name"],
  ),
  tool(
    "scuttle_design_create_tokens",
    "Create or Update Design Tokens",
    "Upsert CSS custom property tokens (colors, typography, spacing, radii) on a design file (defaults to the thread's newest file if fileId is omitted).",
    {
      fileId: str(1),
      tokens: {
        type: "array",
        items: obj({ name: str(1), value: str(1), group: s }, ["name", "value"]),
      },
    },
    ["tokens"],
  ),
  tool(
    "scuttle_design_create_artboard",
    "Create Design Artboard",
    "Create an artboard on a page (defaults to the thread's newest file if fileId is omitted). Auto-positions side-by-side (maxRight + 80px) when x is omitted.",
    {
      fileId: str(1),
      pageId: s,
      name: str(1),
      width: { type: "number", default: 1440 },
      height: { type: "number", default: 900 },
      x: { type: "number" },
      y: { type: "number" },
      fitContent: { type: "boolean", default: false },
      background: { type: "string", default: "#ffffff" },
      html: s,
      css: s,
    },
    ["name"],
  ),
  tool(
    "scuttle_design_write_html",
    "Write HTML to Artboard",
    "Write or update HTML/CSS on an artboard (modes: insert-children, replace-children, replace-node, prepend-children). Assigns stable data-scuttle-node IDs.",
    {
      artboardId: str(1),
      targetNodeId: s,
      mode: {
        type: "string",
        enum: ["insert-children", "replace-children", "replace-node", "prepend-children"],
        default: "insert-children",
      },
      html: s,
      css: s,
    },
    ["artboardId", "html"],
  ),
  tool(
    "scuttle_design_update_styles",
    "Update Node Inline Styles",
    "Merge inline CSS properties onto one or more nodes by data-scuttle-node ID.",
    { artboardId: str(1), nodeIds: strArr(), styles: { type: "object", additionalProperties: s } },
    ["artboardId", "nodeIds", "styles"],
  ),
  tool(
    "scuttle_design_set_text_content",
    "Set Node Text Content",
    "Update the text content of a single node by nodeId.",
    { artboardId: str(1), nodeId: str(1), text: s },
    ["artboardId", "nodeId", "text"],
  ),
  tool(
    "scuttle_design_get_tree_summary",
    "Get Artboard DOM Tree Summary",
    "Return a compact indented summary of nodes and IDs inside an artboard.",
    { artboardId: str(1), maxDepth: { type: "integer", minimum: 0 } },
    ["artboardId"],
  ),
  tool(
    "scuttle_design_get_node_info",
    "Get Node Details",
    "Inspect tag, name, text, classes, inline styles, childCount, and outer HTML of a node.",
    { artboardId: str(1), nodeId: str(1) },
    ["artboardId", "nodeId"],
  ),
  tool(
    "scuttle_design_get_computed_styles",
    "Get Real Computed Styles",
    "Render the artboard in headless Chromium and read real getComputedStyle values and bounding rects.",
    { artboardId: str(1), nodeIds: strArr() },
    ["artboardId", "nodeIds"],
  ),
  tool(
    "scuttle_design_get_screenshot",
    "Capture Artboard or Node Screenshot",
    "Render the artboard (or a specific nodeId) in Chromium and return PNG dimensions and base64/dataUrl.",
    {
      artboardId: str(1),
      nodeId: s,
      scale: { type: "number", minimum: 0.5, maximum: 4, default: 1 },
    },
    ["artboardId"],
  ),
  tool(
    "scuttle_design_export",
    "Export Artboard to PNG File",
    "Render and save a high-res PNG export (default 2x) to disk and return filePath + metadata.",
    {
      artboardId: str(1),
      nodeId: s,
      scale: { type: "number", minimum: 0.5, maximum: 4, default: 2 },
      saveDir: s,
    },
    ["artboardId"],
  ),
  tool(
    "scuttle_design_get_jsx",
    "Export Artboard or Node as React JSX",
    "Convert an artboard or node into clean React JSX ('tailwind' or 'inline-styles').",
    {
      artboardId: str(1),
      nodeId: s,
      format: { type: "string", enum: ["tailwind", "inline-styles"], default: "tailwind" },
      includeNodeIds: { type: "boolean", default: false },
      componentName: s,
    },
    ["artboardId"],
  ),
  tool(
    "scuttle_design_delete_nodes",
    "Delete Nodes",
    "Remove nodes by nodeId from an artboard.",
    { artboardId: str(1), nodeIds: strArr() },
    ["artboardId", "nodeIds"],
  ),
  tool(
    "scuttle_design_duplicate_nodes",
    "Duplicate Nodes",
    "Clone nodes by nodeId with fresh data-scuttle-node IDs inserted right after each original.",
    { artboardId: str(1), nodeIds: strArr() },
    ["artboardId", "nodeIds"],
  ),
  tool(
    "scuttle_design_rename_nodes",
    "Rename Nodes",
    "Set data-name labels on nodes by nodeId.",
    {
      artboardId: str(1),
      updates: {
        type: "array",
        minItems: 1,
        items: obj({ nodeId: str(1), name: s }, ["nodeId", "name"]),
      },
    },
    ["artboardId", "updates"],
  ),
  tool(
    "scuttle_design_get_selection",
    "Get Canvas Selection",
    "Read the user's currently selected page, artboard, and node IDs in a design file (defaults to the thread's newest file if fileId is omitted).",
    { fileId: str(1) },
  ),
  tool(
    "scuttle_design_finish_working_on_nodes",
    "Finish Working on Artboards",
    "Clear live agent presence and working indicators on artboards after design edits are complete.",
    { artboardIds: { type: "array", items: str(1) } },
  ),
  ...DESIGN_COMMENT_MCP_TOOLS,
];

export const DESIGN_MCP_TOOL_NAMES = DESIGN_MCP_TOOLS.map((t) => t.name);

export const dispatchDesignMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  ctx: McpSessionContext,
  service: DesignServiceShape,
  options?: DesignMcpDispatchOptions,
): Promise<unknown> => {
  if (DESIGN_COMMENT_TOOL_SET.has(name)) {
    return await dispatchDesignCommentMcpTool(name, args, ctx, service);
  }
  const label = resolveActorLabel(ctx, options);

  switch (name) {
    case "scuttle_design_get_guide":
      return await run(service.getGuide(Schema.decodeUnknownSync(GuideArgs)(args).topic));
    case "scuttle_design_list_files": {
      const parsed = Schema.decodeUnknownSync(ListFilesArgs)(args);
      if (parsed.projectId && parsed.projectId !== ctx.projectId) {
        throw new Error(
          `Access denied: cannot list design files for project "${parsed.projectId}".`,
        );
      }
      if (parsed.scope === "project" || parsed.projectId) {
        return await run(service.listFiles({ projectId: ProjectId.make(ctx.projectId) }));
      }
      const files = await run(service.listFiles({ threadId: ThreadId.make(ctx.threadId) }));
      return files.filter((f) => f.projectId === undefined || f.projectId === ctx.projectId);
    }
    case "scuttle_design_create_file": {
      const parsed = Schema.decodeUnknownSync(CreateFileArgs)(args);
      return await run(
        service.createFile({
          name: parsed.name,
          projectId: ProjectId.make(ctx.projectId),
          threadId: ThreadId.make(ctx.threadId),
        }),
      );
    }
    case "scuttle_design_get_basic_info": {
      const file = await resolveOwnedFile(
        service,
        ctx,
        Schema.decodeUnknownSync(OptionalFileIdArgs)(args).fileId,
      );
      const detail = await run(service.getFileDetail(file.id));
      const openCommentCount = (detail.comments ?? []).filter(
        (c) => c.state.kind === "open",
      ).length;
      return {
        file: detail.file,
        pages: detail.pages,
        tokens: detail.tokens,
        artboards: detail.artboards.map(({ html: _h, css: _c, ...meta }) => meta),
        openCommentCount,
        ...(detail.selection ? { selection: detail.selection } : {}),
      };
    }
    case "scuttle_design_create_page": {
      const parsed = Schema.decodeUnknownSync(CreatePageArgs)(args);
      const file = await resolveOwnedFile(service, ctx, parsed.fileId);
      return await run(service.createPage(file.id, { name: parsed.name }));
    }
    case "scuttle_design_create_tokens": {
      const parsed = Schema.decodeUnknownSync(CreateTokensArgs)(args);
      const file = await resolveOwnedFile(service, ctx, parsed.fileId);
      return await run(service.upsertTokens(file.id, { tokens: parsed.tokens }));
    }
    case "scuttle_design_create_artboard": {
      const { fileId: requestedFileId, ...rest } =
        Schema.decodeUnknownSync(CreateArtboardArgs)(args);
      const file = await resolveOwnedFile(service, ctx, requestedFileId);
      const artboard = await run(service.createArtboard(file.id, rest));
      await emitDesignPresence(service, ctx, label, artboard);
      return artboard;
    }
    case "scuttle_design_write_html":
      return await runOwnedArtboard(
        args,
        WriteHtmlArgs,
        ctx,
        service,
        async ({ artboardId, ...rest }) => {
          const result = await run(service.writeHtml(artboardId, rest));
          await emitDesignPresence(
            service,
            ctx,
            label,
            result.artboard,
            result.assignedIds[0] ?? rest.targetNodeId,
          );
          return {
            artboardId: result.artboard.id,
            assignedIds: result.assignedIds,
            working: result.artboard.working,
          };
        },
      );
    case "scuttle_design_update_styles":
      return await runOwnedArtboard(
        args,
        UpdateStylesArgs,
        ctx,
        service,
        async ({ artboardId, nodeIds, styles }) => {
          const artboard = await run(service.updateStyles(artboardId, { nodeIds, styles }));
          await emitDesignPresence(service, ctx, label, artboard, nodeIds[0]);
          return { artboardId: artboard.id, updatedAt: artboard.updatedAt };
        },
      );
    case "scuttle_design_set_text_content":
      return await runOwnedArtboard(
        args,
        SetTextArgs,
        ctx,
        service,
        async ({ artboardId, nodeId, text }) => {
          const artboard = await run(service.setTextContent(artboardId, { nodeId, text }));
          await emitDesignPresence(service, ctx, label, artboard, nodeId);
          return { artboardId: artboard.id, updatedAt: artboard.updatedAt };
        },
      );
    case "scuttle_design_get_tree_summary":
      return await runOwnedArtboard(
        args,
        TreeSummaryArgs,
        ctx,
        service,
        ({ artboardId, maxDepth }) => run(service.getTreeSummary(artboardId, maxDepth)),
      );
    case "scuttle_design_get_node_info":
      return await runOwnedArtboard(args, NodeInfoArgs, ctx, service, ({ artboardId, nodeId }) =>
        run(service.getNodeInfo(artboardId, nodeId)),
      );
    case "scuttle_design_get_computed_styles":
      return await runOwnedArtboard(args, NodeIdsArgs, ctx, service, ({ artboardId, nodeIds }) =>
        run(service.getComputedStyles(artboardId, nodeIds)),
      );
    case "scuttle_design_get_screenshot":
      return await runOwnedArtboard(
        args,
        ScreenshotArgs,
        ctx,
        service,
        async ({ artboardId, nodeId, scale }) =>
          formatScreenshotMcpResult(
            await run(
              service.getScreenshot(artboardId, {
                ...(nodeId ? { nodeId } : {}),
                ...(scale !== undefined ? { scale } : {}),
              }),
            ),
          ),
      );
    case "scuttle_design_export":
      return await runOwnedArtboard(
        args,
        ExportArgs,
        ctx,
        service,
        ({ artboardId, nodeId, scale, saveDir }) =>
          run(
            service.exportArtboard(artboardId, {
              ...(nodeId ? { nodeId } : {}),
              ...(scale !== undefined ? { scale } : {}),
              ...(saveDir ? { saveDir } : {}),
            }),
          ),
      );
    case "scuttle_design_get_jsx":
      return await runOwnedArtboard(
        args,
        GetJsxArgs,
        ctx,
        service,
        ({ artboardId, nodeId, format, includeNodeIds, componentName }) =>
          run(
            service.getJsx(artboardId, {
              ...(nodeId ? { nodeId } : {}),
              ...(format ? { format } : {}),
              ...(includeNodeIds !== undefined ? { includeNodeIds } : {}),
              ...(componentName ? { componentName } : {}),
            }),
          ),
      );
    case "scuttle_design_delete_nodes":
      return await runOwnedArtboard(
        args,
        NodeIdsArgs,
        ctx,
        service,
        async ({ artboardId, nodeIds }) => {
          const res = await run(service.deleteNodes(artboardId, nodeIds));
          await emitDesignPresence(service, ctx, label, res.artboard, nodeIds[0]);
          return { artboardId: res.artboard.id, deletedCount: res.deletedCount };
        },
      );
    case "scuttle_design_duplicate_nodes":
      return await runOwnedArtboard(
        args,
        NodeIdsArgs,
        ctx,
        service,
        async ({ artboardId, nodeIds }) => {
          const res = await run(service.duplicateNodes(artboardId, nodeIds));
          await emitDesignPresence(
            service,
            ctx,
            label,
            res.artboard,
            res.duplicatedIds[0] ?? nodeIds[0],
          );
          return { artboardId: res.artboard.id, duplicatedIds: res.duplicatedIds };
        },
      );
    case "scuttle_design_rename_nodes":
      return await runOwnedArtboard(
        args,
        RenameNodesArgs,
        ctx,
        service,
        async ({ artboardId, updates }) => {
          const res = await run(service.renameNodes(artboardId, updates));
          await emitDesignPresence(service, ctx, label, res.artboard, updates[0]?.nodeId);
          return { artboardId: res.artboard.id, updatedCount: res.updatedCount };
        },
      );
    case "scuttle_design_get_selection": {
      const file = await resolveOwnedFile(
        service,
        ctx,
        Schema.decodeUnknownSync(OptionalFileIdArgs)(args).fileId,
      );
      return await run(service.getSelection(file.id));
    }
    case "scuttle_design_finish_working_on_nodes": {
      const artboardIds = Schema.decodeUnknownSync(FinishWorkingArgs)(args).artboardIds ?? [];
      for (const artboardId of artboardIds) await requireOwnedArtboard(service, ctx, artboardId);
      const updated =
        artboardIds.length > 0 ? await run(service.finishWorkingOnNodes(artboardIds)) : [];
      await run(service.clearPresence(ThreadId.make(ctx.threadId)));
      return { cleared: updated.map((a) => a.id) };
    }
    default:
      throw new Error(`Unknown design MCP tool: ${name}`);
  }
};
