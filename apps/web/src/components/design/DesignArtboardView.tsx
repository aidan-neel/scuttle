import type { DesignArtboard, DesignToken } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";
import { buildPreviewSrcDoc, type Viewport } from "./designCanvasModel.ts";

export const ARTBOARD_LABEL_HEIGHT = 24;
const MIN_LABEL_WIDTH = 64;
const MIN_SIZE_CHIP_WIDTH = 180;

interface DesignArtboardViewProps {
  readonly artboard: DesignArtboard;
  readonly tokens: ReadonlyArray<DesignToken>;
  readonly viewport: Viewport;
  readonly height: number;
  readonly selected: boolean;
  readonly showLabel: boolean;
  readonly registerFrame: (artboardId: string, frame: HTMLIFrameElement | null) => void;
  readonly onFrameLoad: (artboard: DesignArtboard, frame: HTMLIFrameElement) => void;
  readonly children?: ReactNode;
}

export function DesignArtboardView({
  artboard,
  tokens,
  viewport,
  height,
  selected,
  showLabel,
  registerFrame,
  onFrameLoad,
  children,
}: DesignArtboardViewProps) {
  const left = viewport.x + artboard.x * viewport.zoom;
  const top = viewport.y + artboard.y * viewport.zoom;
  const width = artboard.width * viewport.zoom;

  return (
    <div
      data-artboard-id={artboard.id}
      className="group/artboard absolute"
      style={{ left, top, width, height: height * viewport.zoom }}
    >
      {showLabel && width >= MIN_LABEL_WIDTH && (
        <div
          className={cn(
            "absolute bottom-full left-0 flex w-full items-center gap-1.5 pb-1.5 text-meta",
            selected ? "text-fg" : "text-fg-muted group-hover/artboard:text-fg-secondary",
          )}
          style={{ height: ARTBOARD_LABEL_HEIGHT }}
        >
          <span className="min-w-0 truncate font-medium">{artboard.name}</span>
          {width >= MIN_SIZE_CHIP_WIDTH && (
            <span className="shrink-0 font-mono text-[0.6875rem] text-fg-faint tabular-nums">
              {artboard.width} × {artboard.fitContent ? "auto" : artboard.height}
            </span>
          )}
          {artboard.working && (
            <span className="ml-auto flex shrink-0 items-center gap-1 text-[#8b7cf8]">
              <span
                aria-hidden
                className="size-1.5 rounded-full bg-current motion-safe:animate-pulse"
              />
              Working
            </span>
          )}
        </div>
      )}
      <div
        className={cn(
          "relative size-full overflow-hidden shadow-[0_0_0_1px_var(--color-edge),0_10px_30px_-14px_rgb(0_0_0/50%)] transition-shadow duration-(--dur-hover)",
          selected
            ? "shadow-[0_0_0_1.5px_var(--color-primary),0_10px_30px_-14px_rgb(0_0_0/50%)]"
            : "group-hover/artboard:shadow-[0_0_0_1px_var(--color-edge-strong),0_10px_30px_-14px_rgb(0_0_0/50%)]",
        )}
        style={{ background: artboard.background }}
      >
        <iframe
          ref={(frame) => registerFrame(artboard.id, frame)}
          title={artboard.name}
          srcDoc={buildPreviewSrcDoc(artboard, tokens)}
          sandbox="allow-same-origin"
          tabIndex={-1}
          onLoad={(event) => onFrameLoad(artboard, event.currentTarget)}
          className="pointer-events-none absolute top-0 left-0 block origin-top-left border-0 bg-transparent"
          style={{ width: artboard.width, height, transform: `scale(${viewport.zoom})` }}
        />
        {children}
      </div>
    </div>
  );
}
