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
  useRef,
  useState,
} from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { LensHud } from "./LensHud.tsx";
import {
  clampLensNumber as clamp,
  computeLensImageRect,
  LENS_TAG_SIZE,
  LENS_TEXTBOX_CARD,
  lensBoxToViewportRect,
  lensContextLabel,
  lensImageSource,
  makeLensBoxId,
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

const ORANGE = "#f97316";
const ORANGE_INK = "#09090b";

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
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const viewport = useViewportSize();

  useEffect(() => {
    if (activeBoxId !== null) {
      inputRef.current?.focus();
    }
  }, [activeBoxId]);
  const imageRect = computeLensImageRect(session, viewport);

  const activeBox =
    activeBoxId === null ? null : (boxes.find((box) => box.id === activeBoxId) ?? null);
  const activeBoxPx = activeBox === null ? null : lensBoxToViewportRect(activeBox, imageRect);
  const activePlacement =
    activeBoxPx === null ? null : placeLensTextbox(activeBoxPx, viewport, LENS_TEXTBOX_CARD);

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
  const imageSource = lensImageSource(session);
  const label = lensContextLabel(session);

  return (
    <div
      data-testid="lens-overlay"
      className="fixed inset-0 z-[100] overflow-hidden bg-[#09090b]/88 text-white select-none"
    >
      <div
        data-testid="lens-stage"
        role="application"
        aria-label="Lens annotation canvas"
        className="absolute cursor-crosshair touch-none select-none"
        style={{
          left: imageRect.left,
          top: imageRect.top,
          width: imageRect.width,
          height: imageRect.height,
        }}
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
          src={imageSource}
          alt=""
          draggable={false}
          className="pointer-events-none block h-full w-full rounded-[4px] shadow-[0_0_0_1px_rgba(255,255,255,0.1),0_24px_80px_-16px_rgba(0,0,0,0.78)]"
        />

        {boxes.map((box) => (
          <div
            key={box.id}
            data-lens-box-id={box.id}
            className={cn(
              "absolute rounded-[3px] border-2 transition-[background-color,box-shadow] duration-100",
              activeBoxId === box.id
                ? "bg-[#f97316]/14 shadow-[0_0_0_1.5px_rgba(9,9,11,0.75)]"
                : "bg-[#f97316]/9 shadow-[0_0_0_1px_rgba(9,9,11,0.65)] hover:bg-[#f97316]/12",
            )}
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.width * 100}%`,
              height: `${box.height * 100}%`,
              borderColor: ORANGE,
            }}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-2.5 -left-2 flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] leading-none font-semibold shadow-[0_0_0_1.5px_rgba(9,9,11,0.8)]"
              style={{ backgroundColor: ORANGE, color: ORANGE_INK }}
            >
              #{box.index}
            </span>
            <button
              type="button"
              tabIndex={0}
              aria-label={`Remove box ${box.index}`}
              className="absolute -top-2.5 -right-2 grid size-5 cursor-pointer place-items-center rounded-full opacity-80 shadow-[0_0_0_1.5px_rgba(9,9,11,0.8)] transition-opacity hover:opacity-100"
              style={{ backgroundColor: ORANGE, color: ORANGE_INK }}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                removeBox(box.id);
              }}
            >
              <Icon icon={XIcon} className="size-3" strokeWidth={2.4} />
            </button>
          </div>
        ))}

        {dragRect !== null && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute rounded-[3px] border-2"
            style={{
              left: `${dragRect.x * 100}%`,
              top: `${dragRect.y * 100}%`,
              width: `${dragRect.width * 100}%`,
              height: `${dragRect.height * 100}%`,
              borderColor: ORANGE,
              backgroundColor: "rgba(249, 115, 22, 0.12)",
              boxShadow: "0 0 0 1.5px rgba(9, 9, 11, 0.7)",
            }}
          />
        )}
      </div>

      {boxes.map((box) => {
        if (box.id === activeBoxId) return null;
        const note = box.note.trim();
        if (note.length === 0) return null;
        const boxPx = lensBoxToViewportRect(box, imageRect);
        const placement = placeLensTextbox(boxPx, viewport, LENS_TAG_SIZE);
        return (
          <button
            key={`tag-${box.id}`}
            type="button"
            tabIndex={0}
            aria-label={`Edit note for box ${box.index}`}
            data-testid="lens-box-tag"
            className="absolute z-10 flex h-7 max-w-[190px] cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-[#17171a]/95 px-2 text-label text-white shadow-[0_10px_30px_-8px_rgba(0,0,0,0.75)] backdrop-blur outline-none transition-colors hover:bg-[#222226] focus-visible:shadow-focus"
            style={{ left: placement.left, top: placement.top }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => setActiveBoxId(box.id)}
          >
            <span
              className="inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none"
              style={{ backgroundColor: ORANGE, color: ORANGE_INK }}
            >
              {box.index}
            </span>
            <span className="truncate">{note}</span>
          </button>
        );
      })}

      {activeBox !== null && activePlacement !== null && (
        <div
          data-testid="lens-box-card"
          className="absolute z-20 flex flex-col gap-2 rounded-card border border-white/12 bg-[#17171a]/96 p-3 text-white shadow-[0_20px_60px_-12px_rgba(0,0,0,0.8),0_0_0_1px_rgba(0,0,0,0.4)] backdrop-blur"
          style={{
            left: activePlacement.left,
            top: activePlacement.top,
            width: LENS_TEXTBOX_CARD.width,
            height: LENS_TEXTBOX_CARD.height,
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-label font-medium text-white/85">
              <span
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold leading-none"
                style={{ backgroundColor: ORANGE, color: ORANGE_INK }}
              >
                #{activeBox.index}
              </span>
              Note
            </span>
            <button
              type="button"
              tabIndex={0}
              aria-label={`Remove box ${activeBox.index}`}
              className="grid size-6 cursor-pointer place-items-center rounded-chip text-white/55 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:shadow-focus"
              onClick={() => removeBox(activeBox.id)}
            >
              <Icon icon={XIcon} className="size-3.5" />
            </button>
          </div>
          <textarea
            ref={inputRef}
            key={activeBox.id}
            data-testid="lens-box-input"
            autoFocus
            value={activeBox.note}
            onChange={(event) => updateNote(activeBox.id, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                void submit();
              }
            }}
            placeholder="What should change here?"
            spellCheck={false}
            className="min-h-0 flex-1 resize-none rounded-control bg-white/[0.06] px-2.5 py-2 text-body text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.09)] outline-none placeholder:text-white/35 focus:shadow-[inset_0_0_0_1px_rgba(249,115,22,0.8)]"
          />
          <div className="flex items-center justify-between gap-2 text-[11px] leading-none text-white/40">
            <span>Enter to send · Shift+Enter for a new line</span>
          </div>
        </div>
      )}

      <LensHud
        label={label}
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
