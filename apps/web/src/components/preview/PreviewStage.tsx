import { X as XIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { PreviewActionInput, PreviewTab } from "@scuttle/contracts";
import { type Ref, useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import {
  displayPreviewAddress,
  fitViewport,
  intentToAction,
  type KeyIntent,
  keyToPreviewIntent,
  normalizeWheelDelta,
  projectClickToViewport,
} from "./previewModel.ts";

const TYPE_FLUSH_MS = 120;
const WHEEL_FLUSH_MS = 70;

function usePreviewInput(
  tabId: string,
  report: (message: string | null) => void,
  onAction: (action: PreviewActionInput) => void,
) {
  const chain = useRef<Promise<void>>(Promise.resolve());
  const typed = useRef("");
  const wheel = useRef(0);
  const typeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const send = (action: PreviewActionInput) => {
    onAction(action);
    chain.current = chain.current.then(async () => {
      try {
        await (await getPlatformApi()).actPreviewTab(tabId, action);
      } catch (cause) {
        report(describeApiError(cause, "The preview didn't accept that input."));
      }
    });
  };
  const flushTyped = () => {
    clearTimeout(typeTimer.current);
    if (typed.current.length > 0) send({ kind: "type", value: typed.current });
    typed.current = "";
  };
  const flushWheel = () => {
    clearTimeout(wheelTimer.current);
    const deltaY = Math.round(wheel.current);
    wheel.current = 0;
    if (deltaY !== 0) send({ kind: "scroll", deltaY });
  };
  const flushAll = () => {
    flushTyped();
    flushWheel();
  };

  const flushRef = useRef(flushAll);
  flushRef.current = flushAll;
  useEffect(() => () => flushRef.current(), []);

  return {
    click: (x: number, y: number) => {
      flushAll();
      send({ kind: "click", x, y });
    },
    key: (intent: KeyIntent) => {
      if (intent.kind === "type") {
        flushWheel();
        typed.current += intent.text;
        clearTimeout(typeTimer.current);
        typeTimer.current = setTimeout(flushTyped, TYPE_FLUSH_MS);
        return;
      }
      flushAll();
      send(intentToAction(intent));
    },
    scroll: (deltaY: number) => {
      flushTyped();
      wheel.current += deltaY;
      clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(flushWheel, WHEEL_FLUSH_MS);
    },
  };
}

const MOBILE_FRAME_PX = 9;

interface PreviewStageProps {
  readonly tab: PreviewTab;
  readonly screenshotUrl: string | null;
  readonly notice: string | null;
  readonly surfaceRef: Ref<HTMLDivElement>;
  readonly onNotice: (message: string | null) => void;
  readonly onReload: () => void;
  readonly onAction: (action: PreviewActionInput) => void;
}

export function PreviewStage({
  tab,
  screenshotUrl,
  notice,
  surfaceRef,
  onNotice,
  onReload,
  onAction,
}: PreviewStageProps) {
  const input = usePreviewInput(tab.id, onNotice, onAction);
  const stageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [failedRevision, setFailedRevision] = useState<number | null>(null);

  useEffect(() => {
    const element = stageRef.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) {
        setBox({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const inset = tab.mobile ? MOBILE_FRAME_PX * 2 : 0;
  const fit = fitViewport(tab.width, tab.height, box.width - inset, box.height - inset);
  const failed = failedRevision === tab.revision;
  const label = tab.title || displayPreviewAddress(tab.url) || "blank page";

  return (
    <div
      ref={stageRef}
      className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-chrome/40 px-4 pt-4 pb-9"
    >
      {fit.width > 0 && (
        <div
          ref={surfaceRef}
          role="application"
          tabIndex={0}
          aria-roledescription="live preview"
          aria-label={`Live preview of ${label}. Click, scroll, or type to interact.`}
          aria-busy={tab.loading}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            const intent = keyToPreviewIntent(event);
            if (intent === null) return;
            event.preventDefault();
            input.key(intent);
          }}
          onWheel={(event) =>
            input.scroll(normalizeWheelDelta(event.deltaY, event.deltaMode, tab.height))
          }
          className={cn(
            "relative shrink-0 outline-none",
            tab.mobile
              ? "rounded-[2.25rem] bg-chrome shadow-[inset_0_0_0_1px_var(--color-edge-strong),var(--shadow-raised)] focus-visible:shadow-[var(--shadow-focus),var(--shadow-raised)]"
              : "rounded-card shadow-[0_0_0_1px_var(--color-edge),var(--shadow-raised)] focus-visible:shadow-[var(--shadow-focus),var(--shadow-raised)]",
          )}
          style={tab.mobile ? { padding: MOBILE_FRAME_PX } : undefined}
        >
          {screenshotUrl !== null && !failed ? (
            <img
              src={screenshotUrl}
              alt={`Screenshot of ${label}`}
              draggable={false}
              width={fit.width}
              height={fit.height}
              onError={() => setFailedRevision(tab.revision)}
              onClick={(event) => {
                const { x, y } = projectClickToViewport(
                  event.clientX,
                  event.clientY,
                  event.currentTarget.getBoundingClientRect(),
                  tab.width,
                  tab.height,
                );
                input.click(x, y);
              }}
              className={cn(
                "block bg-panel select-none",
                tab.mobile ? "rounded-[1.75rem]" : "rounded-card",
              )}
              style={{ width: fit.width, height: fit.height }}
            />
          ) : (
            <div
              className={cn(
                "flex flex-col items-center justify-center gap-2 bg-panel px-6 text-center",
                tab.mobile ? "rounded-[1.75rem]" : "rounded-card",
              )}
              style={{ width: fit.width, height: fit.height }}
            >
              {failed ? (
                <>
                  <p className="text-label text-fg-secondary">The screenshot didn't load.</p>
                  <Button variant="outline" size="sm" onClick={onReload}>
                    Reload page
                  </Button>
                </>
              ) : (
                <Skeleton loading label="Connecting to preview" className="skullet-fill w-full">
                  <div className="flex h-full w-full flex-col gap-3 p-5 text-left">
                    <span skullet-own="" hidden />
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-title font-medium text-fg">Preview viewport</span>
                      <span skullet-block="" className="h-6 w-20 rounded-control" />
                    </div>
                    <div skullet-block="" className="h-32 w-full rounded-card" />
                    <div className="space-y-2">
                      <div className="text-body text-fg">
                        Rendering live browser preview from your local server.
                      </div>
                      <div className="text-label text-fg-muted">
                        Interactive clicks, scrolling, and keyboard input connect automatically.
                      </div>
                    </div>
                  </div>
                </Skeleton>
              )}
            </div>
          )}
        </div>
      )}
      {tab.loading && (
        <div className="pointer-events-none absolute top-2 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-menu px-2.5 py-1 text-meta text-fg-secondary shadow-raised">
          <DotSpinner variant="loading" label="Page loading" className="size-[0.8125rem]" />
          Loading
        </div>
      )}
      {notice === null && fit.width > 0 && (
        <p className="pointer-events-none absolute inset-x-0 bottom-2.5 text-center font-mono text-meta text-fg-muted tabular-nums">
          {Math.round(tab.width)} × {Math.round(tab.height)} ·{" "}
          {Math.round((fit.width / tab.width) * 100)}%
        </p>
      )}
      {notice !== null && (
        <div
          role="status"
          className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-row bg-menu py-1.5 pr-1 pl-3 text-meta text-fg-secondary shadow-raised"
        >
          <span className="size-1.5 shrink-0 rounded-full bg-danger" />
          <span className="min-w-0 flex-1">{notice}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss"
            onClick={() => onNotice(null)}
          >
            <Icon icon={XIcon} />
          </Button>
        </div>
      )}
    </div>
  );
}
