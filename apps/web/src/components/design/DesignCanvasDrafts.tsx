import type { DesignArtboard } from "@scuttle/contracts";
import type { DesignArtboardId } from "@scuttle/shared/ids";
import { DraftMark } from "./DesignCommentOverlay.tsx";
import {
  type DesignTool,
  type MarkTool,
  markFromPoints,
  normalizeDragRect,
  type Point,
  type Viewport,
} from "./designCanvasModel.ts";

export type Gesture =
  | { readonly kind: "idle" }
  | {
      readonly kind: "pan";
      readonly pointerId: number;
      readonly last: Point;
      readonly moved: boolean;
      readonly fromBackground: boolean;
    }
  | {
      readonly kind: "frame";
      readonly pointerId: number;
      readonly start: Point;
      readonly end: Point;
    }
  | {
      readonly kind: "mark";
      readonly pointerId: number;
      readonly tool: MarkTool;
      readonly artboardId: DesignArtboardId;
      readonly points: ReadonlyArray<Point>;
    };

export const IDLE_GESTURE: Gesture = { kind: "idle" };

export const TOOL_CURSOR: Readonly<Record<DesignTool, string>> = {
  select: "cursor-default",
  hand: "cursor-grab",
  text: "cursor-text",
  frame: "cursor-crosshair",
  sticky: "cursor-copy",
  pencil: "cursor-crosshair",
  rect: "cursor-crosshair",
  comment: "cursor-copy",
};

export function GestureDraft({
  gesture,
  viewport,
  artboards,
}: {
  readonly gesture: Gesture;
  readonly viewport: Viewport;
  readonly artboards: ReadonlyArray<DesignArtboard>;
}) {
  if (gesture.kind === "frame") {
    const rect = normalizeDragRect(gesture.start, gesture.end);
    return (
      <div
        aria-hidden
        className="pointer-events-none absolute border-[1.5px] border-primary bg-primary/8"
        style={{
          left: viewport.x + rect.x * viewport.zoom,
          top: viewport.y + rect.y * viewport.zoom,
          width: rect.width * viewport.zoom,
          height: rect.height * viewport.zoom,
        }}
      >
        <span className="absolute top-full left-1/2 mt-1.5 -translate-x-1/2 rounded-chip bg-primary px-1.5 py-0.5 font-mono text-[0.6875rem] whitespace-nowrap text-on-primary tabular-nums">
          {Math.round(rect.width)} × {Math.round(rect.height)}
        </span>
      </div>
    );
  }
  if (gesture.kind !== "mark") return null;
  const artboard = artboards.find((a) => a.id === gesture.artboardId);
  const mark = markFromPoints(gesture.tool, gesture.points);
  if (artboard === undefined || mark === null) return null;
  return <DraftMark viewport={viewport} artboard={artboard} mark={mark} />;
}
