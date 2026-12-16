import { X as XIcon } from "@mynaui/icons-react";
import type { LensBox, LensCaptureSession, LensSubmitPayload } from "@scuttle/contracts";
import {
  formatLensPrompt,
  isDragLargeEnough,
  MIN_LENS_BOX_PX,
  normalizeDragRect,
  placeLensTextbox,
  renumberLensBoxes,
} from "@scuttle/shared/lens";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { LensHud } from "./LensHud.tsx";
import {
  clampLensNumber as clamp,
  computeLensImageRect,
  LENS_TEXTBOX_CARD,
  lensBoxToViewportRect,
  lensContextLabel,
  lensImageSource,
  makeLensBoxId,
  placeLensTag,
  type LensViewport,
} from "@/lens/lensCanvasModel.ts";
import { lensErrorText } from "@/lens/lensSubmission.ts";
import { renderAnnotatedLensImage } from "@/lens/renderAnnotatedImage.ts";
import { cn } from "@/lib/utils";

export interface LensCanvasProps {
  readonly session: LensCaptureSession;
  readonly onCancel: () => void;
  readonly onSubmit: (payload: LensSubmitPayload) => void | Promise<void>;
}

interface DragState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly currentX: number;
  readonly currentY: number;
  readonly hitBoxId: string | null;
}

const corners = ["top-0 left-0", "top-0 left-full", "top-full left-0", "top-full left-full"];

const useViewportSize = (): LensViewport => {
  const [size, setSize] = useState<LensViewport>(() =>
    typeof window === "undefined"
      ? { width: 1280, height: 720 }
      : { width: window.innerWidth, height: window.innerHeight },
  );

  useEffect(() => {
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return size;
};

export function LensCanvas({ session, onCancel, onSubmit }: LensCanvasProps) {
  const [boxes, setBoxes] = useState<ReadonlyArray<LensBox>>([]);
  const [activeBoxId, setActiveBoxId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [cardHeight, setCardHeight] = useState<number>(LENS_TEXTBOX_CARD.height);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const maskId = useId();

  const viewport = useViewportSize();
  const imageRect = computeLensImageRect(session, viewport);
  const noteViewport = { width: viewport.width, height: viewport.height - 60 };
  const activeBox = boxes.find((box) => box.id === activeBoxId);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;

    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
    setCardHeight(input.parentElement?.offsetHeight ?? LENS_TEXTBOX_CARD.height);
  }, [activeBox]);

  const cardSize = { ...LENS_TEXTBOX_CARD, height: Math.max(cardHeight, LENS_TEXTBOX_CARD.height) };
  const activePlacement = activeBox && {
    ...cardSize,
    ...placeLensTextbox(lensBoxToViewportRect(activeBox, imageRect), noteViewport, cardSize),
  };

  const removeBox = (boxId: string) => {
    setBoxes((current) => renumberLensBoxes(current.filter((box) => box.id !== boxId)));
    setActiveBoxId((current) => (current === boxId ? null : current));
  };

  const updateNote = (boxId: string, note: string) => {
    setBoxes((current) => current.map((box) => (box.id === boxId ? { ...box, note } : box)));
  };

  const submit = async () => {
    if (submitting) return;
    if (session.targetThreadId === null) {
      setSubmitError(null);
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const ordered = renumberLensBoxes(boxes);
      const imageBase64 = await renderAnnotatedLensImage(session, ordered);
      const prompt = formatLensPrompt({
        appName: session.appName,
        windowTitle: session.windowTitle,
        boxes: ordered,
      });
      await onSubmit({
        sessionId: session.sessionId,
        imageBase64,
        mimeType: "image/png",
        appName: session.appName,
        windowTitle: session.windowTitle,
        boxes: ordered,
        prompt,
        targetThreadId: session.targetThreadId,
      });
    } catch (error) {
      setSubmitError(lensErrorText(error, "Could not send this capture."));
    } finally {
      setSubmitting(false);
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const pointX = clamp(event.clientX - rect.left, 0, rect.width);
    const pointY = clamp(event.clientY - rect.top, 0, rect.height);
    const target = event.target;
    const hitElement =
      target instanceof Element ? target.closest<HTMLElement>("[data-lens-box-id]") : null;
    const hitBoxId =
      hitElement?.dataset.lensBoxId !== undefined &&
      boxes.some((box) => box.id === hitElement.dataset.lensBoxId)
        ? hitElement.dataset.lensBoxId
        : null;
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setActiveBoxId(null);
    setDrag({
      pointerId: event.pointerId,
      startX: pointX,
      startY: pointY,
      currentX: pointX,
      currentY: pointY,
      hitBoxId,
    });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const pointX = clamp(event.clientX - rect.left, 0, rect.width);
    const pointY = clamp(event.clientY - rect.top, 0, rect.height);
    setDrag((current) =>
      current !== null && current.pointerId === event.pointerId
        ? { ...current, currentX: pointX, currentY: pointY }
        : current,
    );
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const endX = clamp(event.clientX - rect.left, 0, rect.width);
    const endY = clamp(event.clientY - rect.top, 0, rect.height);
    const start = { x: drag.startX, y: drag.startY };
    const end = { x: endX, y: endY };
    const hitBoxId = drag.hitBoxId;
    setDrag(null);
    if (
      typeof event.currentTarget.hasPointerCapture === "function" &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (isDragLargeEnough(start, end, MIN_LENS_BOX_PX) && rect.width > 0 && rect.height > 0) {
      const normalized = normalizeDragRect(start, end, {
        width: rect.width,
        height: rect.height,
      });
      const nextBox: LensBox = {
        id: makeLensBoxId(),
        index: 1,
        x: normalized.x,
        y: normalized.y,
        width: normalized.width,
        height: normalized.height,
        note: "",
      };
      setBoxes((current) => renumberLensBoxes([...current, nextBox]));
      setActiveBoxId(nextBox.id);
      return;
    }
    if (hitBoxId !== null) setActiveBoxId(hitBoxId);
  };

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (drag !== null) {
        setDrag(null);
        return;
      }
      onCancel();
      return;
    }
    const target = event.target;
    const inButton = target instanceof Element && target.closest("button") !== null;
    if (event.key === "Enter" && !event.shiftKey) {
      if (inButton) return;
      event.preventDefault();
      event.stopPropagation();
      void submit();
      return;
    }
    const inTextArea =
      target instanceof HTMLTextAreaElement ||
      document.activeElement instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable);
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "z" &&
      !inTextArea &&
      boxes.length > 0
    ) {
      event.preventDefault();
      const last = boxes[boxes.length - 1];
      setBoxes((current) => renumberLensBoxes(current.slice(0, -1)));
      if (last !== undefined) {
        setActiveBoxId((current) => (current === last.id ? null : current));
      }
    }
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const dragRect =
    drag === null || imageRect.width <= 0 || imageRect.height <= 0
      ? null
      : normalizeDragRect(
          { x: drag.startX, y: drag.startY },
          { x: drag.currentX, y: drag.currentY },
          { width: imageRect.width, height: imageRect.height },
        );
  const selections = dragRect === null ? boxes : [...boxes, { ...dragRect, id: null }];

  return (
    <div
      data-testid="lens-overlay"
      className={cn(
        "fixed inset-0 z-[100] overflow-hidden bg-black/38 text-white select-none",
        session.windowBounds === null && "backdrop-blur-[2px]",
      )}
    >
      <div
        data-testid="lens-stage"
        role="application"
        aria-label="Lens annotation canvas"
        className="absolute cursor-crosshair touch-none select-none"
        style={imageRect}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        onLostPointerCapture={(event) =>
          setDrag((current) =>
            current !== null && current.pointerId === event.pointerId ? null : current,
          )
        }
      >
        <img
          src={lensImageSource(session)}
          alt=""
          draggable={false}
          className="pointer-events-none block size-full rounded-[6px] shadow-[0_0_0_1px_rgba(255,255,255,0.2),0_28px_80px_-12px_rgba(0,0,0,0.62)]"
        />

        {selections.length > 0 && (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 size-full rounded-[6px]"
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
          >
            <mask id={maskId}>
              <rect width="1" height="1" fill="white" />
              {selections.map(({ id, x, y, width, height }) => (
                <rect key={id ?? "drag"} x={x} y={y} width={width} height={height} fill="black" />
              ))}
            </mask>
            <rect width="1" height="1" fill="rgba(0,0,0,0.36)" mask={`url(#${maskId})`} />
          </svg>
        )}

        {selections.map((box) => (
          <div
            key={box.id ?? "drag"}
            data-lens-box-id={box.id}
            className={cn(
              "group absolute border border-white/94 bg-transparent transition-none",
              box.id === null && "pointer-events-none",
              box.id === activeBoxId
                ? "shadow-[0_0_0_1px_rgba(0,0,0,0.58),0_0_0_3px_rgba(255,255,255,0.14)]"
                : "shadow-[0_0_0_1px_rgba(0,0,0,0.48)]",
            )}
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.width * 100}%`,
              height: `${box.height * 100}%`,
            }}
          >
            {corners.map((corner) => (
              <span
                key={corner}
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute size-[5.5px] -translate-1/2 rounded-[1px] bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.48)]",
                  corner,
                )}
              />
            ))}
            {box.id !== null && (
              <>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1.5 left-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-[5px] border border-white/20 bg-[#1c1c1e]/86 px-1 text-[10px] leading-none font-medium text-white/95 tabular-nums shadow-sm backdrop-blur-md"
                >
                  {box.index}
                </span>
                <button
                  type="button"
                  tabIndex={0}
                  aria-label={`Remove box ${box.index}`}
                  className="absolute top-1.5 right-1.5 grid size-[18px] place-items-center rounded-[5px] border border-white/20 bg-[#1c1c1e]/86 text-white/75 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[#2c2c2e] hover:text-white focus-visible:opacity-100"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => removeBox(box.id)}
                >
                  <Icon icon={XIcon} className="size-3" />
                </button>
              </>
            )}
          </div>
        ))}

        {dragRect && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute rounded-[5px] border border-white/18 bg-[#1c1c1e]/84 px-1.5 py-0.5 font-mono text-[10px] leading-4 whitespace-nowrap text-white/88 tabular-nums backdrop-blur-md transition-none"
            style={{
              left: clamp(
                (dragRect.x + dragRect.width) * imageRect.width + 8,
                0,
                imageRect.width - 100,
              ),
              top: clamp(
                (dragRect.y + dragRect.height) * imageRect.height + 8,
                0,
                imageRect.height - 26,
              ),
            }}
          >
            {Math.round(dragRect.width * session.imageWidth)} ×{" "}
            {Math.round(dragRect.height * session.imageHeight)}
          </span>
        )}
      </div>

      {boxes.map((box) => {
        if (box.id === activeBoxId) return null;
        const note = box.note.trim();
        if (note.length === 0) return null;

        const placement = placeLensTag(
          lensBoxToViewportRect(box, imageRect),
          noteViewport,
          activePlacement,
        );

        return (
          <button
            key={`tag-${box.id}`}
            type="button"
            tabIndex={0}
            aria-label={`Edit note for box ${box.index}`}
            data-testid="lens-box-tag"
            title={note}
            className="absolute z-10 flex h-[24px] max-w-[210px] items-center gap-1.5 rounded-[7px] border border-white/15 bg-[#1c1c1e]/82 px-2 text-[11.5px] text-white/90 shadow-[0_6px_20px_rgba(0,0,0,0.44),inset_0_0.5px_0_rgba(255,255,255,0.14)] backdrop-blur-xl transition-colors hover:bg-[#2a2a2e]/90"
            style={{ left: placement.left, top: placement.top }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => setActiveBoxId(box.id)}
          >
            <span className="grid h-4 min-w-4 shrink-0 place-items-center rounded-[4px] bg-white/12 px-1 text-[10px] leading-none font-medium tabular-nums">
              {box.index}
            </span>
            <span className="truncate">{note}</span>
          </button>
        );
      })}

      {activeBox && activePlacement && (
        <div
          data-testid="lens-box-card"
          className="absolute z-20 flex max-h-[120px] min-h-[40px] items-start gap-2 rounded-[10px] border border-white/16 bg-[#1c1c1e]/84 px-2.5 py-2 shadow-[0_14px_38px_rgba(0,0,0,0.52),inset_0_0.5px_0_rgba(255,255,255,0.18)] backdrop-blur-2xl"
          style={{
            left: activePlacement.left,
            top: activePlacement.top,
            width: activePlacement.width,
          }}
        >
          <span className="mt-0.5 inline-flex size-[20px] shrink-0 items-center justify-center rounded-[5px] bg-white/12 text-[11px] font-medium text-white/90 tabular-nums">
            {activeBox.index}
          </span>
          <textarea
            ref={inputRef}
            key={activeBox.id}
            data-testid="lens-box-input"
            rows={1}
            autoFocus
            value={activeBox.note}
            onChange={(event) => updateNote(activeBox.id, event.target.value)}
            placeholder="Add note…"
            aria-label={`Note for box ${activeBox.index}`}
            spellCheck={false}
            className="max-h-[96px] min-h-[22px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-0.5 text-[13px] leading-[1.38] text-white outline-none placeholder:text-white/38"
          />
          <button
            type="button"
            tabIndex={0}
            aria-label="Send capture"
            disabled={session.targetThreadId === null || submitting}
            className="grid size-[22px] place-items-center rounded-[5px] text-white/45 enabled:hover:bg-white/10 enabled:hover:text-white disabled:opacity-35"
            onClick={() => void submit()}
          >
            ↵
          </button>
          <button
            type="button"
            tabIndex={0}
            aria-label={`Remove box ${activeBox.index}`}
            className="grid size-[22px] place-items-center rounded-[5px] text-white/40 hover:bg-white/10 hover:text-white"
            onClick={() => removeBox(activeBox.id)}
          >
            <Icon icon={XIcon} className="size-3.5" />
          </button>
        </div>
      )}

      <LensHud
        label={lensContextLabel(session)}
        boxCount={boxes.length}
        targetThreadId={session.targetThreadId}
        targetThreadTitle={session.targetThreadTitle}
        submitting={submitting}
        submitError={submitError}
        onSubmit={() => void submit()}
        onCancel={onCancel}
      />
    </div>
  );
}
