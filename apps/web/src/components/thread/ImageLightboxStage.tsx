import {
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Minus as MinusIcon,
  Plus as PlusIcon,
} from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import type { ImageZoom } from "./useImageZoom.ts";

export function ImageLightboxStage({
  fitContent = false,
  zoom,
  imageId,
  src,
  alt,
}: {
  readonly fitContent?: boolean;
  readonly zoom: ImageZoom;
  readonly imageId: string;
  readonly src: string | undefined;
  readonly alt: string;
}) {
  const { scale, x, y } = zoom.view;
  return (
    <div
      {...zoom.stageProps}
      data-image-stage=""
      className={cn(
        "relative flex touch-none items-center justify-center overflow-hidden bg-black/20 select-none",
        fitContent ? "min-h-[min(10rem,40dvh)] flex-none" : "min-h-0 flex-1",
        src !== undefined && (scale > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"),
      )}
    >
      {src !== undefined && (
        <img
          key={imageId}
          ref={zoom.imageRef}
          src={src}
          alt={alt}
          draggable={false}
          referrerPolicy="no-referrer"
          style={{ transform: `translate(${x}px, ${y}px) scale(${scale})` }}
          className={cn(
            "max-w-full object-contain",
            fitContent ? "max-h-[min(42rem,calc(80dvh-5.5rem))]" : "max-h-full",
            zoom.glide && "transition-transform duration-200 ease-out-quint",
          )}
        />
      )}
    </div>
  );
}

export function ImageLightboxControls({
  zoom,
  ready,
  position,
  total,
  onStep,
}: {
  readonly zoom: ImageZoom;
  readonly ready: boolean;
  readonly position: number;
  readonly total: number;
  readonly onStep: (delta: number) => void;
}) {
  const fits = zoom.percent === null;
  return (
    <footer className="flex h-11 shrink-0 items-center justify-between gap-3 border-t border-dialog-line px-1.5">
      <div className="flex items-center gap-1">
        {total > 1 && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Previous image"
              onClick={() => onStep(-1)}
            >
              <Icon icon={ChevronLeftIcon} />
            </Button>
            <span
              data-image-counter=""
              aria-live="polite"
              className="min-w-10 text-center text-meta text-fg-muted tabular-nums"
            >
              {position} / {total}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Next image"
              onClick={() => onStep(1)}
            >
              <Icon icon={ChevronRightIcon} />
            </Button>
          </>
        )}
      </div>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Zoom out"
          disabled={!ready || fits}
          focusableWhenDisabled
          onClick={zoom.zoomOut}
        >
          <Icon icon={MinusIcon} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="md"
          data-image-zoom=""
          title={fits ? undefined : "Fit to window"}
          disabled={!ready || fits}
          focusableWhenDisabled
          onClick={zoom.fit}
          className="min-w-14 px-1.5 text-meta tabular-nums"
        >
          {fits ? "Fit" : `${zoom.percent}%`}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Zoom in"
          disabled={!ready || zoom.atMax}
          focusableWhenDisabled
          onClick={zoom.zoomIn}
        >
          <Icon icon={PlusIcon} />
        </Button>
      </div>
    </footer>
  );
}
