import type {
  DesignArtboard,
  DesignComment,
  DesignFileDetail,
  DesignPresence,
} from "@scuttle/contracts";
import type { DesignArtboardId, DesignCommentId } from "@scuttle/shared/ids";
import {
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils.ts";
import { DesignArtboardView } from "./DesignArtboardView.tsx";
import { GestureDraft, IDLE_GESTURE, TOOL_CURSOR, type Gesture } from "./DesignCanvasDrafts.tsx";
import { type CommentDraft, DesignCommentOverlay } from "./DesignCommentOverlay.tsx";
import {
  type DesignTool,
  frameFromDrag,
  markFromPoints,
  panBy,
  type Point,
  type Rect,
  screenToWorld,
  type Size,
  toolForKey,
  type Viewport,
} from "./designCanvasModel.ts";
import { hitTestNode, measureNode, type NodeHit } from "./designHitTest.ts";
import { DesignPresenceCursor } from "./DesignPresenceCursor.tsx";
import { DesignTextEditor } from "./DesignTextEditor.tsx";
import { DesignToolDock, DesignZoomMenu } from "./DesignToolDock.tsx";
import { isEditableTarget, isInsideCanvas, useCanvasNavigation } from "./useCanvasNavigation.ts";

export interface DesignCanvasActions {
  readonly selectNode: (artboardId: DesignArtboardId, nodeId: string | null) => void;
  readonly setText: (artboardId: DesignArtboardId, nodeId: string, text: string) => Promise<void>;
  readonly createFrame: (rect: Rect) => Promise<void>;
  readonly saveComment: (draft: CommentDraft, text: string, send: boolean) => Promise<void>;
  readonly resolveComment: (comment: DesignComment) => Promise<void>;
  readonly deleteComment: (comment: DesignComment) => Promise<void>;
  readonly sendComment: (comment: DesignComment) => Promise<void>;
}

interface DesignCanvasViewportProps {
  readonly detail: DesignFileDetail;
  readonly artboards: ReadonlyArray<DesignArtboard>;
  readonly viewport: Viewport;
  readonly onViewportChange: Dispatch<SetStateAction<Viewport>>;
  readonly onResize: (size: Size) => void;
  readonly onFit: () => void;
  readonly selectedArtboardId: DesignArtboardId | null;
  readonly onSelectArtboard: (artboardId: DesignArtboardId | null) => void;
  readonly presence: DesignPresence | null;
  readonly showLabels: boolean;
  readonly actions: DesignCanvasActions;
  readonly emptyMessage: string | null;
}

interface NodeTarget extends NodeHit {
  readonly artboardId: DesignArtboardId;
}

const IDLE = IDLE_GESTURE;
const MIN_MARK = 6;

export function DesignCanvasViewport({
  detail,
  artboards,
  viewport,
  onViewportChange,
  onResize,
  onFit,
  selectedArtboardId,
  onSelectArtboard,
  presence,
  showLabels,
  actions,
  emptyMessage,
}: DesignCanvasViewportProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const framesRef = useRef(new Map<string, HTMLIFrameElement>());
  const nav = useCanvasNavigation(canvasRef, onViewportChange, onResize);
  const [tool, setTool] = useState<DesignTool>("select");
  const [gesture, setGestureState] = useState<Gesture>(IDLE);
  const gestureRef = useRef<Gesture>(IDLE);
  const setGesture = (next: Gesture) => {
    gestureRef.current = next;
    setGestureState(next);
  };
  const [measured, setMeasured] = useState<Readonly<Record<string, number>>>({});
  const [selectedNode, setSelectedNode] = useState<NodeTarget | null>(null);
  const [editing, setEditing] = useState<NodeTarget | null>(null);
  const [draft, setDraft] = useState<CommentDraft | null>(null);
  const [activeCommentId, setActiveCommentId] = useState<DesignCommentId | null>(null);
  const [presencePoint, setPresencePoint] = useState<(Point & { artboardId: string }) | null>(null);
  const [loadTick, setLoadTick] = useState(0);

  const heightOf = (artboard: DesignArtboard) =>
    artboard.fitContent ? (measured[artboard.id] ?? artboard.height) : artboard.height;
  const comments = detail.comments ?? [];
  const presenceArtboard =
    presence !== null && presence.fileId === detail.file.id
      ? artboards.find((a) => a.id === presence.artboardId)
      : undefined;

  const presenceNodeId = presence?.nodeId;
  const presenceHeight = presenceArtboard === undefined ? 0 : heightOf(presenceArtboard);

  useEffect(() => {
    if (presenceArtboard === undefined) return setPresencePoint(null);
    const hit =
      presenceNodeId === undefined
        ? null
        : measureNode(framesRef.current.get(presenceArtboard.id), presenceNodeId);
    setPresencePoint({
      artboardId: presenceArtboard.id,
      x: hit === null ? presenceArtboard.width / 2 : hit.rect.x + hit.rect.width / 2,
      y: hit === null ? Math.min(presenceHeight, 2000) / 2 : hit.rect.y + hit.rect.height / 2,
    });
  }, [presenceArtboard, presenceNodeId, presenceHeight, loadTick]);

  const toCanvasPoint = (clientX: number, clientY: number): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };

  const artboardAt = (world: Point) =>
    artboards.findLast(
      (a) =>
        world.x >= a.x &&
        world.x <= a.x + a.width &&
        world.y >= a.y &&
        world.y <= a.y + heightOf(a),
    );

  const nodeAt = (artboard: DesignArtboard, local: Point): NodeTarget | null => {
    const hit = hitTestNode(framesRef.current.get(artboard.id), local);
    return hit === null ? null : { ...hit, artboardId: artboard.id };
  };

  const refocus = () => canvasRef.current?.focus({ preventScroll: true });

  const resetTransient = () => {
    setDraft(null);
    setEditing(null);
    setActiveCommentId(null);
  };

  const chooseTool = (next: DesignTool) => {
    resetTransient();
    setTool(next);
  };

  const selectNode = (target: NodeTarget | null, artboard: DesignArtboard) => {
    setSelectedNode(target);
    onSelectArtboard(artboard.id);
    actions.selectNode(artboard.id, target?.nodeId ?? null);
  };

  const startEditing = (target: NodeTarget | null, artboard: DesignArtboard) => {
    selectNode(target, artboard);
    if (target?.editable) setEditing(target);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!isInsideCanvas(event) || target?.closest("[data-canvas-control]")) return;
    event.preventDefault();
    canvasRef.current?.focus({ preventScroll: true });
    const screen = toCanvasPoint(event.clientX, event.clientY);
    const wantsPan =
      event.button === 1 || (event.button === 0 && (nav.spaceHeld || tool === "hand"));
    const capture = () => event.currentTarget.setPointerCapture(event.pointerId);
    const startPan = (fromBackground: boolean) => {
      event.preventDefault();
      capture();
      setGesture({
        kind: "pan",
        pointerId: event.pointerId,
        last: screen,
        moved: false,
        fromBackground,
      });
    };
    if (wantsPan) return startPan(false);
    if (event.button !== 0) return;
    resetTransient();
    const world = screenToWorld(viewport, screen);
    const artboard = artboardAt(world);
    const local =
      artboard === undefined ? null : { x: world.x - artboard.x, y: world.y - artboard.y };

    if (tool === "frame") {
      capture();
      return setGesture({ kind: "frame", pointerId: event.pointerId, start: world, end: world });
    }
    if (artboard === undefined || local === null) {
      return tool === "select" ? startPan(true) : undefined;
    }
    if (tool === "pencil" || tool === "rect") {
      capture();
      return setGesture({
        kind: "mark",
        pointerId: event.pointerId,
        tool,
        artboardId: artboard.id,
        points: [local],
      });
    }
    const node = nodeAt(artboard, local);
    if (tool === "comment" || tool === "sticky") {
      return setDraft({
        artboardId: artboard.id,
        nodeId: node?.nodeId ?? null,
        x: local.x,
        y: local.y,
        mark: { kind: "pin" },
        tone: tool === "sticky" ? "sticky" : "comment",
      });
    }
    if (tool === "text") return startEditing(node, artboard);
    selectNode(node, artboard);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (gesture.kind === "idle" || gesture.pointerId !== event.pointerId) return;
    const screen = toCanvasPoint(event.clientX, event.clientY);
    if (gesture.kind === "pan") {
      const dx = screen.x - gesture.last.x;
      const dy = screen.y - gesture.last.y;
      onViewportChange((v) => panBy(v, dx, dy));
      return setGesture({
        ...gesture,
        last: screen,
        moved: gesture.moved || Math.abs(dx) + Math.abs(dy) > 2,
      });
    }
    const world = screenToWorld(viewport, screen);
    if (gesture.kind === "frame") return setGesture({ ...gesture, end: world });
    const artboard = artboards.find((a) => a.id === gesture.artboardId);
    if (artboard === undefined) return;
    const local = { x: world.x - artboard.x, y: world.y - artboard.y };
    setGesture({
      ...gesture,
      points:
        gesture.tool === "rect" ? [gesture.points[0] ?? local, local] : [...gesture.points, local],
    });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (gesture.kind === "idle" || gesture.pointerId !== event.pointerId) return;
    setGesture(IDLE);
    if (gesture.kind === "pan") {
      if (gesture.fromBackground && !gesture.moved) {
        setSelectedNode(null);
        onSelectArtboard(null);
      }
      return;
    }
    if (gesture.kind === "frame") {
      setTool("select");
      void actions.createFrame(frameFromDrag(gesture.start, gesture.end));
      return;
    }
    const artboard = artboards.find((a) => a.id === gesture.artboardId);
    const mark = markFromPoints(gesture.tool, gesture.points);
    if (artboard === undefined || mark === null) return;
    const { rect } = mark;
    if (rect.width < MIN_MARK && rect.height < MIN_MARK) return;
    const node = nodeAt(artboard, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    setDraft({
      artboardId: artboard.id,
      nodeId: node?.nodeId ?? null,
      x: rect.x + rect.width,
      y: rect.y,
      mark,
      tone: "comment",
    });
  };

  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (tool !== "select" || !isInsideCanvas(event)) return;
    const world = screenToWorld(viewport, toCanvasPoint(event.clientX, event.clientY));
    const artboard = artboardAt(world);
    if (artboard === undefined) return;
    startEditing(nodeAt(artboard, { x: world.x - artboard.x, y: world.y - artboard.y }), artboard);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!isInsideCanvas(event) || isEditableTarget(event.target)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const handled = (run: () => void) => {
      event.preventDefault();
      run();
    };
    if (event.code === "Space") return handled(nav.holdSpace);
    if (event.key === "Escape") {
      return handled(() => {
        resetTransient();
        setSelectedNode(null);
        setTool("select");
      });
    }
    if (event.key === "+" || event.key === "=") return handled(nav.zoomIn);
    if (event.key === "-") return handled(nav.zoomOut);
    if (event.key === "!" || (event.shiftKey && event.code === "Digit1")) return handled(onFit);
    if (event.shiftKey) return;
    const next = toolForKey(event.key);
    if (next !== null) handled(() => chooseTool(next));
  };

  const onFrameLoad = (artboard: DesignArtboard, frame: HTMLIFrameElement) => {
    const body = frame.contentDocument?.body;
    if (body && artboard.fitContent && body.scrollHeight > 0) {
      const height = body.scrollHeight;
      setMeasured((prev) =>
        prev[artboard.id] === height ? prev : { ...prev, [artboard.id]: height },
      );
    }
    if (selectedNode?.artboardId === artboard.id) {
      const hit = measureNode(frame, selectedNode.nodeId);
      setSelectedNode(hit === null ? null : { ...hit, artboardId: artboard.id });
    }
    setLoadTick((tick) => tick + 1);
  };

  const screenRectOf = (artboardId: string, rect: Rect) => {
    const artboard = artboards.find((a) => a.id === artboardId);
    if (artboard === undefined) return null;
    return {
      left: viewport.x + (artboard.x + rect.x) * viewport.zoom,
      top: viewport.y + (artboard.y + rect.y) * viewport.zoom,
      width: rect.width * viewport.zoom,
      height: rect.height * viewport.zoom,
    };
  };

  const nodeBox =
    selectedNode === null ? null : screenRectOf(selectedNode.artboardId, selectedNode.rect);
  const editBox = editing === null ? null : screenRectOf(editing.artboardId, editing.rect);
  const presenceScreen =
    presencePoint === null ||
    presenceArtboard === undefined ||
    presencePoint.artboardId !== presenceArtboard.id
      ? null
      : {
          x: viewport.x + (presenceArtboard.x + presencePoint.x) * viewport.zoom,
          y: viewport.y + (presenceArtboard.y + presencePoint.y) * viewport.zoom,
        };

  return (
    <div
      ref={canvasRef}
      role="application"
      aria-label="Design canvas"
      aria-roledescription="canvas"
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setGesture(IDLE)}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      className={cn(
        "@container/canvas relative min-h-0 flex-1 touch-none overflow-hidden bg-chrome outline-none select-none",
        gesture.kind === "pan"
          ? "cursor-grabbing"
          : nav.spaceHeld
            ? "cursor-grab"
            : TOOL_CURSOR[tool],
      )}
    >
      {artboards.map((artboard) => (
        <DesignArtboardView
          key={artboard.id}
          artboard={artboard}
          tokens={detail.tokens}
          viewport={viewport}
          height={heightOf(artboard)}
          selected={artboard.id === selectedArtboardId && selectedNode === null}
          showLabel={showLabels}
          registerFrame={(id, frame) => {
            if (frame === null) framesRef.current.delete(id);
            else framesRef.current.set(id, frame);
          }}
          onFrameLoad={onFrameLoad}
        />
      ))}

      {nodeBox !== null && editing === null && (
        <span
          aria-hidden
          className="pointer-events-none absolute rounded-[2px] shadow-[0_0_0_1.5px_var(--color-primary)]"
          style={nodeBox}
        />
      )}

      <GestureDraft gesture={gesture} viewport={viewport} artboards={artboards} />

      <DesignCommentOverlay
        viewport={viewport}
        artboards={artboards}
        comments={comments}
        activeCommentId={activeCommentId}
        onActiveCommentChange={setActiveCommentId}
        draft={draft}
        onCancelDraft={() => {
          setDraft(null);
          refocus();
        }}
        onSaveDraft={async (saved, text, send) => {
          await actions.saveComment(saved, text, send);
          setDraft(null);
          refocus();
        }}
        onResolve={async (comment) => {
          await actions.resolveComment(comment);
          setActiveCommentId(null);
        }}
        onDelete={async (comment) => {
          await actions.deleteComment(comment);
          setActiveCommentId(null);
        }}
        onSend={actions.sendComment}
      />

      {editing !== null && editBox !== null && (
        <DesignTextEditor
          key={`${editing.artboardId}:${editing.nodeId}`}
          left={editBox.left}
          top={editBox.top}
          width={editBox.width}
          initialText={editing.text}
          onCancel={() => {
            setEditing(null);
            refocus();
          }}
          onCommit={async (text) => {
            await actions.setText(editing.artboardId, editing.nodeId, text);
            setEditing(null);
            refocus();
          }}
        />
      )}

      {presenceScreen !== null && presence !== null && (
        <DesignPresenceCursor point={presenceScreen} label={presence.label} />
      )}

      {emptyMessage !== null && (
        <p className="pointer-events-none absolute inset-0 m-auto h-fit max-w-72 text-center text-label text-pretty text-fg-muted">
          {emptyMessage}
        </p>
      )}

      <DesignToolDock tool={tool} onToolChange={chooseTool} />
      <DesignZoomMenu
        zoom={viewport.zoom}
        onZoomIn={nav.zoomIn}
        onZoomOut={nav.zoomOut}
        onZoomTo={nav.zoomTo}
        onFit={onFit}
      />
    </div>
  );
}
