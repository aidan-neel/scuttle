import { omitUndefined } from "@scuttle/shared/object";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  CreateDesignArtboardInput,
  CreateDesignFileInput,
  CreateDesignPageInput,
  DesignArtboard,
  DesignJsxFormat,
  DesignWriteMode,
  SetDesignTextInput,
  UpdateDesignArtboardInput,
  UpdateDesignSelectionInput,
  UpdateDesignStylesInput,
  UpsertDesignTokensInput,
  WriteDesignHtmlInput,
} from "@scuttle/contracts";
import type { DesignArtboardId, DesignFileId, ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { CdpBrowserEngine } from "./browser/CdpBrowserEngine.ts";
import { makeDesignCommentOps } from "./design/designComments.ts";
import {
  type DesignCanvasErrorReason,
  DesignCanvasError,
  makeError,
} from "./design/designErrors.ts";
import { DESIGN_GUIDE_TOPICS, DESIGN_GUIDES } from "./design/designGuides.ts";
import {
  applyDeleteNodes,
  applyDuplicateNodes,
  applyRenameNodes,
  applySetTextContent,
  applyUpdateStyles,
  applyWriteHtml,
  assertNodesExist,
  buildArtboardDocument,
  getNodeInfo as extractNodeInfo,
  summarizeTree,
} from "./design/designHtmlOps.ts";
import { htmlToJsx } from "./design/designJsx.ts";
import { createDesignPresenceStore, makeDesignPresenceOps } from "./design/designPresence.ts";
import * as designStore from "./design/designStore.ts";
import * as EventBus from "./EventBus.ts";

const writeExportFile = (filePath: string, bytes: Uint8Array) => {
  NodeFS.mkdirSync(NodePath.dirname(filePath), { recursive: true });
  NodeFS.writeFileSync(filePath, bytes);
};

export interface WriteHtmlResult {
  readonly artboard: DesignArtboard;
  readonly assignedIds: ReadonlyArray<string>;
  readonly tree: string;
}
export interface ScreenshotResult {
  readonly artboardId: DesignArtboardId;
  readonly nodeId?: string;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly mimeType: "image/png";
  readonly bytes: Uint8Array;
  readonly base64: string;
}

const REPLACE_MODES = new Set<DesignWriteMode | undefined>(["replace-children", "replace-node"]);

const makeService = (externalEngine?: CdpBrowserEngine) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const { db } = yield* Sqlite.SqliteDatabase;
    const eventBus = yield* EventBus.EventBus;
    const engine = externalEngine
      ? externalEngine
      : yield* Effect.acquireRelease(
          Effect.sync(() => new CdpBrowserEngine()),
          (owned) => Effect.promise(() => owned.dispose()),
        );
    const presence = createDesignPresenceStore();
    const presenceSupport = makeDesignPresenceOps(presence, eventBus);
    yield* presenceSupport.subscribeThreadCleanup();

    const requireFound = <T>(val: T | null, msg: string) =>
      val
        ? Effect.succeed(val)
        : Effect.fail(new DesignCanvasError({ reason: "not_found", detail: msg }));

    const requireArtboard = (id: DesignArtboardId) =>
      requireFound(designStore.getArtboard(db, id), `Design artboard "${id}" was not found.`);

    const notFound = <T>(val: T | null, label: string, id: string) =>
      requireFound(val, `Design ${label} "${id}" was not found.`);

    const emitFile = (fileId: DesignFileId) => {
      const file = designStore.getFileById(db, fileId);
      if (file) eventBus.publishSync({ kind: "design.file.upserted", file });
    };

    const mutateArtboard = <R>(
      id: DesignArtboardId,
      fn: (cur: DesignArtboard) => { readonly patch: UpdateDesignArtboardInput; readonly extra: R },
      reason: DesignCanvasErrorReason = "invalid_input",
    ) =>
      Effect.gen(function* () {
        const cur = yield* requireArtboard(id);
        const { patch, extra } = yield* Effect.try({
          try: () => fn(cur),
          catch: (e) => makeError(reason, e),
        });
        const artboard = designStore.updateArtboard(db, id, patch)!;
        eventBus.publishSync({ kind: "design.artboard.upserted", artboard });
        return { artboard, extra };
      });

    const requireNodes = (a: DesignArtboard, nodeIds: ReadonlyArray<string>) =>
      Effect.try({
        try: () => assertNodesExist(a.html, nodeIds),
        catch: (e) => makeError("not_found", e),
      });

    const mutateNodes = <R>(
      id: DesignArtboardId,
      nodeIds: ReadonlyArray<string>,
      fn: (cur: DesignArtboard) => { readonly patch: UpdateDesignArtboardInput; readonly extra: R },
    ) =>
      mutateArtboard(
        id,
        (cur) => {
          assertNodesExist(cur.html, nodeIds);
          return fn(cur);
        },
        "not_found",
      );

    const buildDoc = (a: DesignArtboard) =>
      buildArtboardDocument(a, designStore.listTokensByFile(db, a.fileId));

    const renderPng = (
      a: DesignArtboard,
      opts?: { readonly nodeId?: string; readonly scale?: number },
    ) => {
      const scale = Math.min(4, Math.max(0.5, opts?.scale ?? 1));
      const selector = opts?.nodeId
        ? `[data-scuttle-node="${opts.nodeId.replace(/["\\]/g, "\\$&")}"]`
        : undefined;
      return requireNodes(a, opts?.nodeId ? [opts.nodeId] : []).pipe(
        Effect.andThen(
          Effect.tryPromise({
            try: () =>
              engine.renderHtmlToPng(buildDoc(a), {
                width: a.width,
                height: a.height,
                fitContent: a.fitContent,
                scale,
                ...(selector ? { selector } : {}),
              }),
            catch: (e) => makeError("browser_error", e),
          }),
        ),
        Effect.map((r) => ({
          artboardId: a.id,
          ...(opts?.nodeId ? { nodeId: opts.nodeId } : {}),
          scale,
          width: r.width,
          height: r.height,
          mimeType: "image/png" as const,
          bytes: r.bytes,
          base64: r.base64,
        })),
      );
    };

    return {
      listFiles: Effect.fn("DesignCanvasService.listFiles")(function* (
        filter?: designStore.ListDesignFilesFilter,
      ) {
        return yield* Effect.try({
          try: () => designStore.listFiles(db, filter),
          catch: (e) => makeError("io", e),
        });
      }),
      getFileById: Effect.fn("DesignCanvasService.getFileById")(function* (fileId: DesignFileId) {
        return yield* notFound(designStore.getFileById(db, fileId), "file", fileId);
      }),
      createFile: Effect.fn("DesignCanvasService.createFile")(function* (
        input: CreateDesignFileInput,
      ) {
        const created = yield* Effect.try({
          try: () => designStore.createFile(db, input),
          catch: (e) => makeError("invalid_input", e),
        });
        eventBus.publishSync({ kind: "design.file.upserted", file: created.file });
        return created;
      }),
      getFileDetail: Effect.fn("DesignCanvasService.getFileDetail")(function* (
        fileId: DesignFileId,
      ) {
        return yield* notFound(designStore.getFileDetail(db, fileId), "file", fileId);
      }),
      deleteFile: Effect.fn("DesignCanvasService.deleteFile")(function* (fileId: DesignFileId) {
        if (!designStore.deleteFile(db, fileId)) return yield* notFound(null, "file", fileId);
        presenceSupport.clearThreads(presence.clearFile(fileId));
        eventBus.publishSync({ kind: "design.file.deleted", fileId });
      }),
      getArtboard: Effect.fn("DesignCanvasService.getArtboard")(function* (id: DesignArtboardId) {
        return yield* requireArtboard(id);
      }),
      createPage: Effect.fn("DesignCanvasService.createPage")(function* (
        fileId: DesignFileId,
        input: CreateDesignPageInput,
      ) {
        const page = yield* notFound(designStore.createPage(db, fileId, input), "file", fileId);
        emitFile(fileId);
        return page;
      }),
      upsertTokens: Effect.fn("DesignCanvasService.upsertTokens")(function* (
        fileId: DesignFileId,
        input: UpsertDesignTokensInput,
      ) {
        const tokens = yield* notFound(designStore.upsertTokens(db, fileId, input), "file", fileId);
        emitFile(fileId);
        return tokens;
      }),
      createArtboard: Effect.fn("DesignCanvasService.createArtboard")(function* (
        fileId: DesignFileId,
        input: CreateDesignArtboardInput,
      ) {
        const artboard = yield* requireFound(
          designStore.createArtboard(db, fileId, input),
          `Design file "${fileId}" or target page was not found.`,
        );
        eventBus.publishSync({ kind: "design.artboard.upserted", artboard });
        emitFile(fileId);
        return artboard;
      }),
      updateArtboard: Effect.fn("DesignCanvasService.updateArtboard")(function* (
        id: DesignArtboardId,
        input: UpdateDesignArtboardInput,
      ) {
        const artboard = yield* notFound(designStore.updateArtboard(db, id, input), "artboard", id);
        eventBus.publishSync({ kind: "design.artboard.upserted", artboard });
        return artboard;
      }),
      deleteArtboard: Effect.fn("DesignCanvasService.deleteArtboard")(function* (
        id: DesignArtboardId,
      ) {
        const deleted = yield* notFound(designStore.deleteArtboard(db, id), "artboard", id);
        presenceSupport.clearThreads(presence.clearArtboards([id]));
        eventBus.publishSync({
          kind: "design.artboard.deleted",
          fileId: deleted.fileId,
          artboardId: deleted.id,
        });
        emitFile(deleted.fileId);
      }),
      writeHtml: Effect.fn("DesignCanvasService.writeHtml")(function* (
        id: DesignArtboardId,
        input: WriteDesignHtmlInput,
      ) {
        const res = yield* mutateArtboard(id, (cur) => {
          const w = applyWriteHtml(cur.html, {
            ...omitUndefined({ targetNodeId: input.targetNodeId || undefined, mode: input.mode }),
            html: input.html,
          });
          const nextCss =
            input.css === undefined
              ? cur.css
              : !input.targetNodeId && REPLACE_MODES.has(input.mode)
                ? input.css
                : cur.css.trim() && input.css.trim()
                  ? `${cur.css}\n${input.css}`
                  : input.css || cur.css;
          return { patch: { html: w.html, css: nextCss, working: true }, extra: w };
        });
        return {
          artboard: res.artboard,
          assignedIds: res.extra.assignedIds,
          tree: res.extra.tree,
        };
      }),
      updateStyles: Effect.fn("DesignCanvasService.updateStyles")(function* (
        id: DesignArtboardId,
        input: UpdateDesignStylesInput,
      ) {
        const res = yield* mutateNodes(id, input.nodeIds, (cur) => {
          const s = applyUpdateStyles(cur.html, input.nodeIds, input.styles);
          return { patch: { html: s.html, working: true }, extra: undefined };
        });
        return res.artboard;
      }),
      setTextContent: Effect.fn("DesignCanvasService.setTextContent")(function* (
        id: DesignArtboardId,
        input: SetDesignTextInput,
      ) {
        const res = yield* mutateArtboard(
          id,
          (cur) => ({
            patch: { html: applySetTextContent(cur.html, input.nodeId, input.text), working: true },
            extra: undefined,
          }),
          "not_found",
        );
        return res.artboard;
      }),
      deleteNodes: Effect.fn("DesignCanvasService.deleteNodes")(function* (
        id: DesignArtboardId,
        nodeIds: ReadonlyArray<string>,
      ) {
        const res = yield* mutateNodes(id, nodeIds, (cur) => {
          const d = applyDeleteNodes(cur.html, nodeIds);
          return { patch: { html: d.html, working: true }, extra: d.deletedCount };
        });
        return { artboard: res.artboard, deletedCount: res.extra };
      }),
      duplicateNodes: Effect.fn("DesignCanvasService.duplicateNodes")(function* (
        id: DesignArtboardId,
        nodeIds: ReadonlyArray<string>,
      ) {
        const res = yield* mutateNodes(id, nodeIds, (cur) => {
          const d = applyDuplicateNodes(cur.html, nodeIds);
          return { patch: { html: d.html, working: true }, extra: d.duplicatedIds };
        });
        return { artboard: res.artboard, duplicatedIds: res.extra };
      }),
      renameNodes: Effect.fn("DesignCanvasService.renameNodes")(function* (
        id: DesignArtboardId,
        updates: ReadonlyArray<{ readonly nodeId: string; readonly name: string }>,
      ) {
        const res = yield* mutateNodes(
          id,
          updates.map((u) => u.nodeId),
          (cur) => {
            const r = applyRenameNodes(cur.html, updates);
            return { patch: { html: r.html }, extra: r.updatedCount };
          },
        );
        return { artboard: res.artboard, updatedCount: res.extra };
      }),
      getTreeSummary: Effect.fn("DesignCanvasService.getTreeSummary")(function* (
        id: DesignArtboardId,
        maxDepth?: number,
      ) {
        const cur = yield* requireArtboard(id);
        return { artboardId: id, summary: summarizeTree(cur.html, maxDepth) };
      }),
      getNodeInfo: Effect.fn("DesignCanvasService.getNodeInfo")(function* (
        id: DesignArtboardId,
        nodeId: string,
      ) {
        const cur = yield* requireArtboard(id);
        return yield* requireFound(
          extractNodeInfo(cur.html, id, nodeId),
          `Node "${nodeId}" was not found in artboard "${id}".`,
        );
      }),
      getComputedStyles: Effect.fn("DesignCanvasService.getComputedStyles")(function* (
        id: DesignArtboardId,
        nodeIds: ReadonlyArray<string>,
      ) {
        const a = yield* requireArtboard(id);
        yield* requireNodes(a, nodeIds);
        return yield* Effect.tryPromise({
          try: () =>
            engine.extractComputedStyles(buildDoc(a), {
              width: a.width,
              height: a.height,
              fitContent: a.fitContent,
              nodeIds,
            }),
          catch: (e) => makeError("browser_error", e),
        });
      }),
      getScreenshot: Effect.fn("DesignCanvasService.getScreenshot")(function* (
        id: DesignArtboardId,
        opts?: { readonly nodeId?: string; readonly scale?: number },
      ) {
        return yield* renderPng(yield* requireArtboard(id), opts);
      }),
      exportArtboard: Effect.fn("DesignCanvasService.exportArtboard")(function* (
        id: DesignArtboardId,
        opts?: { readonly nodeId?: string; readonly scale?: number; readonly saveDir?: string },
      ) {
        const a = yield* requireArtboard(id);
        const scale = opts?.scale ?? 2;
        const r = yield* renderPng(a, { ...(opts?.nodeId ? { nodeId: opts.nodeId } : {}), scale });
        const dir = NodePath.resolve(
          opts?.saveDir ?? NodePath.join(config.dataDir, "design-exports"),
        );
        const filePath = NodePath.join(
          dir,
          `${a.id}${opts?.nodeId ? `-${opts.nodeId}` : ""}@${scale}x.png`,
        );
        yield* Effect.try({
          try: () => writeExportFile(filePath, r.bytes),
          catch: (e) => makeError("io", e),
        });
        return {
          artboardId: r.artboardId,
          ...(r.nodeId ? { nodeId: r.nodeId } : {}),
          scale: r.scale,
          width: r.width,
          height: r.height,
          mimeType: "image/png" as const,
          base64: r.base64,
          filePath,
        };
      }),
      getJsx: Effect.fn("DesignCanvasService.getJsx")(function* (
        id: DesignArtboardId,
        opts?: {
          readonly nodeId?: string;
          readonly format?: DesignJsxFormat;
          readonly includeNodeIds?: boolean;
          readonly componentName?: string;
        },
      ) {
        const a = yield* requireArtboard(id);
        const format = opts?.format ?? "tailwind";
        const code = yield* Effect.try({
          try: () =>
            htmlToJsx(a.html, {
              format,
              includeNodeIds: opts?.includeNodeIds ?? false,
              ...omitUndefined({
                componentName: opts?.componentName || undefined,
                targetNodeId: opts?.nodeId || undefined,
              }),
            }),
          catch: (e) => makeError("not_found", e),
        });
        return {
          artboardId: id,
          ...(opts?.nodeId ? { nodeId: opts.nodeId } : {}),
          format,
          code,
          ...(a.css.trim() ? { css: a.css } : {}),
        };
      }),
      setSelection: Effect.fn("DesignCanvasService.setSelection")(function* (
        fileId: DesignFileId,
        input: UpdateDesignSelectionInput,
      ) {
        const selection = yield* notFound(
          designStore.setSelection(db, fileId, input),
          "file",
          fileId,
        );
        eventBus.publishSync({ kind: "design.selection.updated", selection });
        return selection;
      }),
      getSelection: Effect.fn("DesignCanvasService.getSelection")(function* (fileId: DesignFileId) {
        return yield* notFound(designStore.getSelection(db, fileId), "file", fileId);
      }),
      finishWorkingOnNodes: Effect.fn("DesignCanvasService.finishWorkingOnNodes")(function* (
        artboardIds: ReadonlyArray<DesignArtboardId>,
      ) {
        const updated = yield* Effect.sync(() =>
          designStore.setWorkingState(db, artboardIds, false),
        );
        presenceSupport.clearThreads(presence.clearArtboards(artboardIds));
        for (const artboard of updated)
          eventBus.publishSync({ kind: "design.artboard.upserted", artboard });
        return updated;
      }),
      listWorkingArtboardIds: Effect.fn("DesignCanvasService.listWorkingArtboardIds")(function* (
        threadId: ThreadId,
      ) {
        return yield* Effect.sync(() => designStore.listWorkingArtboardIds(db, threadId));
      }),
      ...presenceSupport.ops,
      ...makeDesignCommentOps({
        db,
        eventBus,
        requireFound,
        hasFile: (fileId) => designStore.getFileById(db, fileId) !== null,
      }),
      getGuide: Effect.fn("DesignCanvasService.getGuide")(function* (topic = "workflow") {
        const instructions = yield* requireFound(
          DESIGN_GUIDES[topic] ?? null,
          `Unknown guide topic "${topic}". Available topics: ${DESIGN_GUIDE_TOPICS.join(", ")}.`,
        );
        return { topic, instructions };
      }),
    };
  });

export type DesignCanvasShape = Effect.Success<ReturnType<typeof makeService>>;

export class DesignCanvasService extends Context.Service<DesignCanvasService, DesignCanvasShape>()(
  "scuttle/server/DesignCanvasService",
) {}

export const layer = (engine?: CdpBrowserEngine) =>
  Layer.effect(DesignCanvasService, makeService(engine).pipe(Effect.map(DesignCanvasService.of)));
