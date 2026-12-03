import { omitUndefined } from "@scuttle/shared/object";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { summarizeTree } from "../services/design/designHtmlOps.ts";
import {
  CreateArtboardArgs,
  CreateFileArgs,
  CreatePageArgs,
  CreateTokensArgs,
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
  ListFilesArgs,
  NodeIdsArgs,
  NodeInfoArgs,
  OptionalFileIdArgs,
  ownedArtboardRunner,
  RenameNodesArgs,
  requireOwnedArtboard,
  resolveActorLabel,
  resolveOwnedFile,
  runDesignEffect as run,
  ScreenshotArgs,
  SetTextArgs,
  TreeSummaryArgs,
  UpdateArtboardArgs,
  UpdateStylesArgs,
  WriteHtmlArgs,
} from "./designCommentTools.ts";
import { DESIGN_MCP_TOOLS } from "./designToolDefs.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

export const DESIGN_MCP_TOOL_NAMES = DESIGN_MCP_TOOLS.map((t) => t.name);

export const dispatchDesignMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  service: DesignServiceShape,
  options?: DesignMcpDispatchOptions,
): Promise<unknown> => {
  if (DESIGN_COMMENT_TOOL_SET.has(name)) {
    return await dispatchDesignCommentMcpTool(name, args, session, service);
  }
  const label = resolveActorLabel(session, options);
  const owned = ownedArtboardRunner(args, session, service);

  switch (name) {
    case "scuttle_design_get_guide":
      return await run(service.getGuide(Schema.decodeUnknownSync(GuideArgs)(args).topic));
    case "scuttle_design_list_files": {
      const parsed = Schema.decodeUnknownSync(ListFilesArgs)(args);
      if (parsed.projectId && parsed.projectId !== session.projectId) {
        throw new Error(
          `Access denied: cannot list design files for project "${parsed.projectId}".`,
        );
      }
      if (parsed.scope === "project" || parsed.projectId) {
        return await run(service.listFiles({ projectId: ProjectId.make(session.projectId) }));
      }
      const files = await run(service.listFiles({ threadId: ThreadId.make(session.threadId) }));
      return files.filter((f) => f.projectId === undefined || f.projectId === session.projectId);
    }
    case "scuttle_design_create_file": {
      const parsed = Schema.decodeUnknownSync(CreateFileArgs)(args);
      return await run(
        service.createFile({
          name: parsed.name,
          projectId: ProjectId.make(session.projectId),
          threadId: ThreadId.make(session.threadId),
        }),
      );
    }
    case "scuttle_design_get_basic_info": {
      const file = await resolveOwnedFile(
        service,
        session,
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
        ...omitUndefined({ selection: detail.selection }),
      };
    }
    case "scuttle_design_create_page": {
      const parsed = Schema.decodeUnknownSync(CreatePageArgs)(args);
      const file = await resolveOwnedFile(service, session, parsed.fileId);
      return await run(service.createPage(file.id, { name: parsed.name }));
    }
    case "scuttle_design_create_tokens": {
      const parsed = Schema.decodeUnknownSync(CreateTokensArgs)(args);
      const file = await resolveOwnedFile(service, session, parsed.fileId);
      return await run(service.upsertTokens(file.id, { tokens: parsed.tokens }));
    }
    case "scuttle_design_create_artboard": {
      const { fileId: requestedFileId, ...rest } =
        Schema.decodeUnknownSync(CreateArtboardArgs)(args);
      const file = await resolveOwnedFile(service, session, requestedFileId);
      const artboard = await run(service.createArtboard(file.id, rest));
      await emitDesignPresence(service, session, label, artboard);
      const { html, css: _css, ...meta } = artboard;
      return html.trim() ? { ...meta, tree: summarizeTree(html) } : meta;
    }
    case "scuttle_design_update_artboard":
      return await owned(UpdateArtboardArgs, async ({ artboardId, ...rest }) => {
        const artboard = await run(service.updateArtboard(artboardId, { ...rest, working: true }));
        await emitDesignPresence(service, session, label, artboard);
        const { html: _html, css: _css, ...meta } = artboard;
        return meta;
      });
    case "scuttle_design_write_html":
      return await owned(WriteHtmlArgs, async ({ artboardId, ...rest }) => {
        const result = await run(service.writeHtml(artboardId, rest));
        await emitDesignPresence(
          service,
          session,
          label,
          result.artboard,
          result.assignedIds[0] ?? rest.targetNodeId,
        );
        return {
          artboardId: result.artboard.id,
          assignedIds: result.assignedIds,
          tree: result.tree,
          working: result.artboard.working,
        };
      });
    case "scuttle_design_update_styles":
      return await owned(UpdateStylesArgs, async ({ artboardId, nodeIds, styles }) => {
        const artboard = await run(service.updateStyles(artboardId, { nodeIds, styles }));
        await emitDesignPresence(service, session, label, artboard, nodeIds[0]);
        return { artboardId: artboard.id, updatedAt: artboard.updatedAt };
      });
    case "scuttle_design_set_text_content":
      return await owned(SetTextArgs, async ({ artboardId, nodeId, text }) => {
        const artboard = await run(service.setTextContent(artboardId, { nodeId, text }));
        await emitDesignPresence(service, session, label, artboard, nodeId);
        return { artboardId: artboard.id, updatedAt: artboard.updatedAt };
      });
    case "scuttle_design_get_tree_summary":
      return await owned(TreeSummaryArgs, ({ artboardId, maxDepth }) =>
        run(service.getTreeSummary(artboardId, maxDepth)),
      );
    case "scuttle_design_get_node_info":
      return await owned(NodeInfoArgs, ({ artboardId, nodeId }) =>
        run(service.getNodeInfo(artboardId, nodeId)),
      );
    case "scuttle_design_get_computed_styles":
      return await owned(NodeIdsArgs, ({ artboardId, nodeIds }) =>
        run(service.getComputedStyles(artboardId, nodeIds)),
      );
    case "scuttle_design_get_screenshot":
      return await owned(ScreenshotArgs, async ({ artboardId, nodeId, scale }) =>
        formatScreenshotMcpResult(
          await run(
            service.getScreenshot(artboardId, {
              ...omitUndefined({ nodeId: nodeId || undefined, scale }),
            }),
          ),
        ),
      );
    case "scuttle_design_export":
      return await owned(ExportArgs, ({ artboardId, nodeId, scale, saveDir }) =>
        run(
          service.exportArtboard(artboardId, {
            ...omitUndefined({ nodeId: nodeId || undefined, scale, saveDir: saveDir || undefined }),
          }),
        ),
      );
    case "scuttle_design_get_jsx":
      return await owned(
        GetJsxArgs,
        ({ artboardId, nodeId, format, includeNodeIds, componentName }) =>
          run(
            service.getJsx(artboardId, {
              ...omitUndefined({
                nodeId: nodeId || undefined,
                format,
                includeNodeIds,
                componentName: componentName || undefined,
              }),
            }),
          ),
      );
    case "scuttle_design_delete_nodes":
      return await owned(NodeIdsArgs, async ({ artboardId, nodeIds }) => {
        const result = await run(service.deleteNodes(artboardId, nodeIds));
        await emitDesignPresence(service, session, label, result.artboard, nodeIds[0]);
        return { artboardId: result.artboard.id, deletedCount: result.deletedCount };
      });
    case "scuttle_design_duplicate_nodes":
      return await owned(NodeIdsArgs, async ({ artboardId, nodeIds }) => {
        const result = await run(service.duplicateNodes(artboardId, nodeIds));
        await emitDesignPresence(
          service,
          session,
          label,
          result.artboard,
          result.duplicatedIds[0] ?? nodeIds[0],
        );
        return { artboardId: result.artboard.id, duplicatedIds: result.duplicatedIds };
      });
    case "scuttle_design_rename_nodes":
      return await owned(RenameNodesArgs, async ({ artboardId, updates }) => {
        const result = await run(service.renameNodes(artboardId, updates));
        await emitDesignPresence(service, session, label, result.artboard, updates[0]?.nodeId);
        return { artboardId: result.artboard.id, updatedCount: result.updatedCount };
      });
    case "scuttle_design_get_selection": {
      const file = await resolveOwnedFile(
        service,
        session,
        Schema.decodeUnknownSync(OptionalFileIdArgs)(args).fileId,
      );
      return await run(service.getSelection(file.id));
    }
    case "scuttle_design_finish_working_on_nodes": {
      const threadId = ThreadId.make(session.threadId);
      const artboardIds =
        Schema.decodeUnknownSync(FinishWorkingArgs)(args).artboardIds ??
        (await run(service.listWorkingArtboardIds(threadId)));
      for (const artboardId of artboardIds)
        await requireOwnedArtboard(service, session, artboardId);
      const updated =
        artboardIds.length > 0 ? await run(service.finishWorkingOnNodes(artboardIds)) : [];
      await run(service.clearPresence(threadId));
      return { cleared: updated.map((a) => a.id) };
    }
    default:
      throw new Error(`Unknown design MCP tool: ${name}`);
  }
};
