import {
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { DesignArtboard, DesignToken } from "@scuttle/contracts";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { buildPreviewSrcDoc, type Size } from "./designCanvasModel.ts";

const STAGE_PADDING = 56;
const MAX_PRESENT_SCALE = 2;

interface DesignPresentModeProps {
  readonly artboards: ReadonlyArray<DesignArtboard>;
  readonly index: number;
  readonly tokens: ReadonlyArray<DesignToken>;
  readonly onStep: (direction: 1 | -1) => void;
  readonly onExit: () => void;
}

export function DesignPresentMode({
  artboards,
  index,
  tokens,
  onStep,
  onExit,
}: DesignPresentModeProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const reduceMotion = useReducedMotion();
  const artboard = artboards[index];

  useEffect(() => {
    const element = stageRef.current;
    if (element === null) return;
    element.focus({ preventScroll: true });
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setStage({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  if (artboard === undefined) return null;
  const scale = Math.min(
    MAX_PRESENT_SCALE,
    Math.max(0.05, (stage.width - STAGE_PADDING * 2) / artboard.width),
    Math.max(0.05, (stage.height - STAGE_PADDING * 2) / artboard.height),
  );

  return (
    <motion.div
      ref={stageRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Presenting ${artboard.name}`}
      tabIndex={-1}
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onExit();
        } else if (event.key === "ArrowRight" || event.key === " ") {
          event.preventDefault();
          onStep(1);
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          onStep(-1);
        }
      }}
      className="absolute inset-0 z-40 grid place-items-center bg-[#0b0b0c] outline-none"
    >
      {stage.width > 0 && (
        <div
          className="relative overflow-hidden shadow-[0_24px_64px_-24px_rgb(0_0_0/80%)]"
          style={{
            width: artboard.width * scale,
            height: artboard.height * scale,
            background: artboard.background,
          }}
        >
          <iframe
            key={artboard.id}
            title={artboard.name}
            srcDoc={buildPreviewSrcDoc(artboard, tokens)}
            sandbox="allow-same-origin"
            tabIndex={-1}
            className="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
            style={{ width: artboard.width, height: artboard.height, transform: `scale(${scale})` }}
          />
        </div>
      )}
      <div className="absolute top-3 right-3 left-3 flex items-center justify-between text-label text-white/70">
        <span className="truncate">
          {artboard.name}
          <span className="ml-2 font-mono text-meta text-white/40 tabular-nums">
            {index + 1} / {artboards.length}
          </span>
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Exit presentation"
          tooltip="Exit (Esc)"
          onClick={onExit}
          className="text-white/70 hover:bg-white/10 hover:text-white"
        >
          <Icon icon={XIcon} />
        </Button>
      </div>
      {artboards.length > 1 && (
        <>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous artboard"
            onClick={() => onStep(-1)}
            className="absolute top-1/2 left-3 -translate-y-1/2 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <Icon icon={ChevronLeftIcon} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next artboard"
            onClick={() => onStep(1)}
            className="absolute top-1/2 right-3 -translate-y-1/2 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <Icon icon={ChevronRightIcon} />
          </Button>
        </>
      )}
    </motion.div>
  );
}
