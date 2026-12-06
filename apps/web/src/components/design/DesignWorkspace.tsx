import { describeApiError } from "@scuttle/client-runtime";
import type {
  DesignComment,
  DesignFile,
  DesignFileDetail,
  DesignPresence,
} from "@scuttle/contracts";
import type { DesignArtboardId, DesignFileId, DesignPageId } from "@scuttle/shared/ids";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { type DesignCanvasActions, DesignCanvasViewport } from "./DesignCanvasViewport.tsx";
import {
  artboardsOnPage,
  buildCommentThreadMessage,
  composeCommentBody,
  computeFitViewport,
  computeSingleViewport,
  DEFAULT_VIEWPORT,
  type DesignViewMode,
  pickActivePage,
  removeArtboard,
  removeComment,
  type Size,
  stepArtboardId,
  upsertArtboard,
  upsertComment,
  type Viewport,
} from "./designCanvasModel.ts";
import { DesignInspectorPanel } from "./DesignInspectorPanel.tsx";
import { DesignPresentMode } from "./DesignPresentMode.tsx";
import { DesignToolbar } from "./DesignToolbar.tsx";

const GRID_PADDING = 64;

interface DesignWorkspaceProps {
  readonly detail: DesignFileDetail;
  readonly files: ReadonlyArray<DesignFile>;
  readonly presence: DesignPresence | null;
  readonly updateDetail: (update: (detail: DesignFileDetail) => DesignFileDetail) => void;
  readonly onSelectFile: (fileId: DesignFileId | null) => void;
  readonly onCreateFile: () => void;
  readonly onSendToThread: (message: string) => Promise<void>;
}

export function DesignWorkspace({
  detail,
  files,
  presence,
  updateDetail,
  onSelectFile,
  onCreateFile,
  onSendToThread,
}: DesignWorkspaceProps) {
  const fileId = detail.file.id;
  const reduceMotion = useReducedMotion();
  const [pageId, setPageId] = useState<DesignPageId | null>(null);
  const [viewMode, setViewMode] = useState<DesignViewMode>("grid");
  const [viewport, setViewport] = useState<Viewport>(DEFAULT_VIEWPORT);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [selectedId, setSelectedId] = useState<DesignArtboardId | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const activePage = pickActivePage(detail, pageId);
  const pageArtboards = artboardsOnPage(detail, activePage?.id ?? null);
  const current = pageArtboards.find((a) => a.id === selectedId) ?? pageArtboards[0] ?? null;
  const visible = viewMode === "single" ? (current === null ? [] : [current]) : pageArtboards;
  const currentIndex = current === null ? -1 : pageArtboards.indexOf(current);

  const fitViewport = (): Viewport =>
    viewMode === "single" && current !== null
      ? computeSingleViewport(current, size)
      : computeFitViewport(pageArtboards, size, GRID_PADDING);
  const fitKey = `${activePage?.id}:${viewMode}:${viewMode === "single" ? current?.id : ""}:${pageArtboards.length > 0}`;
  const measured = size.width > 0 && size.height > 0;

  const [fittedKey, setFittedKey] = useState<string | null>(null);
  if (measured && fittedKey !== fitKey) {
    setFittedKey(fitKey);
    setViewport(fitViewport());
  }

  const report = (fallback: string) => (error: unknown) =>
    setNotice(describeApiError(error, fallback));
  const api = () => getPlatformApi();

  const sendComment = async (comment: DesignComment) => {
    const artboard = detail.artboards.find((a) => a.id === comment.artboardId);
    await onSendToThread(
      buildCommentThreadMessage({
        fileName: detail.file.name,
        artboardName: artboard?.name ?? "Untitled",
        nodeId: comment.nodeId ?? null,
        commentId: comment.id,
        body: comment.body,
      }),
    );
  };

  const actions: DesignCanvasActions = {
    selectNode: (artboardId, nodeId) => {
      void api()
        .then((client) =>
          client.updateDesignSelection(fileId, {
            ...(activePage !== null ? { pageId: activePage.id } : {}),
            artboardId,
            nodeIds: nodeId === null ? [] : [nodeId],
          }),
        )
        .catch(report("Couldn't share your selection with the agent."));
    },
    setText: async (artboardId, nodeId, text) => {
      const artboard = await (await api()).setDesignText(artboardId, { nodeId, text });
      updateDetail((d) => upsertArtboard(d, artboard));
    },
    createFrame: async (rect) => {
      try {
        const artboard = await (
          await api()
        ).createDesignArtboard(fileId, {
          ...(activePage !== null ? { pageId: activePage.id } : {}),
          name: `Frame ${detail.artboards.length + 1}`,
          ...rect,
          background: "#ffffff",
        });
        updateDetail((d) => upsertArtboard(d, artboard));
        setSelectedId(artboard.id);
      } catch (error) {
        report("Couldn't create the frame.")(error);
      }
    },
    saveComment: async (draft, text, send) => {
      const comment = await (
        await api()
      ).createDesignComment(fileId, {
        artboardId: draft.artboardId,
        ...(draft.nodeId !== null ? { nodeId: draft.nodeId } : {}),
        x: Math.round(draft.x),
        y: Math.round(draft.y),
        body: composeCommentBody(draft.mark, text),
      });
      updateDetail((d) => upsertComment(d, comment));
      if (send) {
        void sendComment(comment).catch((error: unknown) =>
          setNotice(
            `Saved the comment, but couldn't send it. ${describeApiError(error, "Try again.")}`,
          ),
        );
      }
    },
    resolveComment: async (comment) => {
      const resolved = await (await api()).updateDesignComment(comment.id, { resolved: true });
      updateDetail((d) => upsertComment(d, resolved));
    },
    deleteComment: async (comment) => {
      await (await api()).deleteDesignComment(comment.id);
      updateDetail((d) => removeComment(d, comment.id));
    },
    sendComment,
  };

  const addPage = () => {
    void (async () => {
      const page = await (
        await api()
      ).createDesignPage(fileId, {
        name: `Page ${detail.pages.length + 1}`,
      });
      updateDetail((d) =>
        d.pages.some((p) => p.id === page.id) ? d : { ...d, pages: [...d.pages, page] },
      );
      setPageId(page.id);
      setSelectedId(null);
    })().catch(report("Couldn't add a page."));
  };

  const step = (direction: 1 | -1) =>
    setSelectedId(stepArtboardId(pageArtboards, current?.id ?? null, direction));
  const emptyMessage =
    pageArtboards.length === 0
      ? "No artboards on this page yet. Draw one with the Frame tool (F), or ask the agent to design something."
      : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <DesignToolbar
        files={files}
        activeFile={detail.file}
        onSelectFile={onSelectFile}
        onCreateFile={onCreateFile}
        onDeleteFile={async () => {
          await (await api()).deleteDesignFile(fileId);
          onSelectFile(files.find((f) => f.id !== fileId)?.id ?? null);
        }}
        pages={detail.pages}
        activePage={activePage}
        onSelectPage={(id) => {
          setPageId(id);
          setSelectedId(null);
        }}
        onAddPage={addPage}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        stepper={
          viewMode === "single" && pageArtboards.length > 1
            ? { index: currentIndex, total: pageArtboards.length }
            : null
        }
        onStep={step}
        onPlay={() => setPresenting(true)}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspectorOpen((open) => !open)}
        shareTarget={current}
        tokens={detail.tokens}
      />
      <div className="relative flex min-h-0 flex-1">
        <DesignCanvasViewport
          detail={detail}
          artboards={visible}
          viewport={viewport}
          onViewportChange={setViewport}
          onResize={setSize}
          onFit={() => setViewport(fitViewport())}
          selectedArtboardId={selectedId}
          onSelectArtboard={setSelectedId}
          presence={presence}
          showLabels={viewMode === "grid"}
          actions={actions}
          emptyMessage={emptyMessage}
        />
        <AnimatePresence initial={false}>
          {inspectorOpen && (
            <motion.div
              key="inspector"
              className="absolute inset-y-0 right-0 z-30 flex"
              initial={reduceMotion ? { opacity: 0 } : { x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={
                reduceMotion
                  ? { opacity: 0 }
                  : { x: 24, opacity: 0, transition: { duration: 0.12 } }
              }
              transition={{ type: "spring", stiffness: 520, damping: 42 }}
            >
              <DesignInspectorPanel
                file={detail.file}
                artboard={current}
                onClose={() => setInspectorOpen(false)}
                onArtboardChange={(artboard) => updateDetail((d) => upsertArtboard(d, artboard))}
                onDeleteArtboard={async (artboardId) => {
                  await (await api()).deleteDesignArtboard(artboardId);
                  updateDetail((d) => removeArtboard(d, artboardId));
                  setSelectedId(null);
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
        {notice !== null && (
          <div
            role="alert"
            className="absolute top-3 left-1/2 z-30 flex max-w-[min(28rem,calc(100%-2rem))] -translate-x-1/2 items-center gap-3 rounded-card bg-menu px-3 py-2 text-label text-fg shadow-menu"
          >
            <span className="min-w-0 flex-1">{notice}</span>
            <button
              type="button"
              tabIndex={0}
              onClick={() => setNotice(null)}
              className="cursor-pointer rounded-chip px-1.5 text-meta text-fg-muted outline-none hover:text-fg focus-visible:shadow-focus"
            >
              Dismiss
            </button>
          </div>
        )}
        {presenting && current !== null && (
          <DesignPresentMode
            artboards={pageArtboards}
            index={Math.max(0, currentIndex)}
            tokens={detail.tokens}
            onStep={step}
            onExit={() => setPresenting(false)}
          />
        )}
      </div>
    </div>
  );
}
