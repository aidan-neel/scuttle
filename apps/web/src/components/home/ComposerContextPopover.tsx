import { Popover } from "@base-ui/react/popover";
import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import { maxCompactAtTokens } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { useCompactAtOverride, writeCompactAtOverride } from "@/components/settings/preferences.ts";
import { LazyCompactAtDialog } from "@/components/shell/lazyDialogs.ts";
import { COMPOSER_ICON_CONTROL } from "@/components/ui/composerControl.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { useComposerReturnFocus } from "@/lib/composerFocus.ts";
import { cn } from "@/lib/utils";
import { ContextRing } from "./ContextRing.tsx";
import { ContextSegments } from "./ContextSegments.tsx";
import { clampCompactAt, type ComposerContextUsage, formatTokens } from "./contextUsage.ts";

const SAVED_FLASH_MS = 1000;

type SaveCompactAt = (tokens: number | null) => Promise<void> | void;

interface ComposerContextPopoverProps {
  readonly usage: ComposerContextUsage;
  readonly compacting?: boolean | undefined;
  readonly threadCompactAtTokens?: number | undefined;
  readonly onCompactAtChange?: SaveCompactAt | undefined;
}

export function ComposerContextPopover({
  usage,
  compacting = false,
  threadCompactAtTokens,
  onCompactAtChange,
}: ComposerContextPopoverProps) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const finalFocus = useComposerReturnFocus(popupRef);
  const budget = useCompactBudget(usage, threadCompactAtTokens, onCompactAtChange);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const { flashing, flash } = useSavedFlash();

  const { usedTokens, windowTokens } = usage;
  const percent = budget.tokens <= 0 ? 0 : Math.min(100, (usedTokens / budget.tokens) * 100);
  const summary = `${formatTokens(usedTokens)} / ${formatTokens(budget.tokens)} used (${Math.round(percent)}%)`;
  const ringState = compacting
    ? "compacting"
    : flashing
      ? "saved"
      : usedTokens >= budget.tokens
        ? "past-budget"
        : "idle";

  return (
    <>
      <Popover.Root open={popoverOpen} onOpenChange={setPopoverOpen}>
        <Popover.Trigger
          openOnHover
          delay={120}
          aria-label={
            compacting
              ? `Context window: Compacting context (${summary})`
              : `Context window: ${summary}`
          }
          data-context-compacting={compacting ? "" : undefined}
          className={cn(
            COMPOSER_ICON_CONTROL,
            "relative flex shrink-0 cursor-pointer items-center justify-center outline-none transition-[background-color,box-shadow] duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus",
          )}
        >
          <ContextRing percent={percent} state={ringState} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="top" align="end" sideOffset={8} className="z-50 outline-none">
            <Popover.Popup
              ref={popupRef}
              aria-label="Context window"
              finalFocus={finalFocus}
              className={cn(POPUP_SURFACE_CLASS, "w-[min(18rem,calc(100vw-1.5rem))] p-1.5")}
            >
              <div className="px-2.5 pt-2 pb-3">
                <div className="mb-2.5 flex items-baseline justify-between gap-3 tabular-nums">
                  <span
                    data-context-popover-compacting={compacting ? "" : undefined}
                    className="text-body font-medium text-fg"
                  >
                    <Shimmer active={compacting}>
                      {compacting ? "Compacting context…" : `${Math.round(percent)}% used`}
                    </Shimmer>
                  </span>
                  <span className="text-label text-fg-muted">
                    {formatTokens(usedTokens)} of {formatTokens(budget.tokens)}
                  </span>
                </div>
                <ContextSegments segments={usage.segments} budgetTokens={budget.tokens} />
              </div>

              <button
                type="button"
                tabIndex={0}
                onClick={() => {
                  setPopoverOpen(false);
                  setDialogOpen(true);
                }}
                aria-label={`Compact at ${formatTokens(budget.tokens)} of ${formatTokens(windowTokens)}`}
                className="group/compact flex h-9 w-full cursor-pointer items-center gap-1 rounded-row bg-fg/6 pr-2 pl-2.5 text-label outline-none transition-colors duration-(--dur-hover) hover:bg-fg/10 focus-visible:shadow-focus"
              >
                <span className="mr-auto text-fg">Compact at</span>
                <span className="text-fg-muted tabular-nums">{formatTokens(budget.tokens)}</span>
                <Icon
                  icon={ChevronRightIcon}
                  className="size-3.5 text-fg-faint transition-colors duration-(--dur-hover) group-hover/compact:text-fg-secondary"
                />
              </button>
              {budget.cappedFrom !== null && (
                <p
                  data-context-capped=""
                  className="px-2.5 pt-2 pb-1 text-meta text-fg-muted tabular-nums"
                >
                  Set to {formatTokens(budget.cappedFrom)}, capped at 80% of{" "}
                  {formatTokens(windowTokens)} window.
                </p>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>

      <LazyMount when={dialogOpen} onDismiss={() => setDialogOpen(false)}>
        <LazyCompactAtDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          currentTokens={budget.tokens}
          defaultTokens={budget.defaultTokens}
          windowTokens={windowTokens}
          hasThreadOverride={budget.hasThreadOverride}
          supportsThreadScope={onCompactAtChange !== undefined}
          onSaveThread={budget.saveThread}
          onSaveDefault={budget.saveDefault}
          onSaved={flash}
        />
      </LazyMount>
    </>
  );
}

/** Where this session compacts: the thread's own budget, else this device's default for the window. */
function useCompactBudget(
  { windowTokens, compactAtTokens: builtInTokens }: ComposerContextUsage,
  threadTokens: number | undefined,
  onThreadChange: SaveCompactAt | undefined,
) {
  const deviceTokens = useCompactAtOverride(windowTokens);
  const defaultTokens =
    deviceTokens === null ? builtInTokens : clampCompactAt(deviceTokens, windowTokens);
  const ownTokens = threadTokens !== undefined && threadTokens > 0 ? threadTokens : null;
  const configured = ownTokens ?? deviceTokens;
  const overMaximum = configured !== null && configured > maxCompactAtTokens(windowTokens);

  const unlessBuiltIn = (tokens: number | null) => (tokens === builtInTokens ? null : tokens);

  const saveThread = async (tokens: number | null) => {
    if (onThreadChange === undefined) {
      writeCompactAtOverride(windowTokens, unlessBuiltIn(tokens));
      return;
    }
    await onThreadChange(unlessBuiltIn(tokens ?? defaultTokens));
  };

  const saveDefault = async (tokens: number) => {
    writeCompactAtOverride(windowTokens, unlessBuiltIn(tokens));
    await onThreadChange?.(unlessBuiltIn(tokens));
  };

  return {
    tokens: ownTokens === null ? defaultTokens : clampCompactAt(ownTokens, windowTokens),
    defaultTokens,
    hasThreadOverride: ownTokens !== null,
    cappedFrom: overMaximum ? configured : null,
    saveThread,
    saveDefault,
  };
}

function useSavedFlash() {
  const [flashes, setFlashes] = useState(0);

  useEffect(() => {
    if (flashes === 0) return;
    const timer = window.setTimeout(() => setFlashes(0), SAVED_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashes]);

  return { flashing: flashes !== 0, flash: () => setFlashes((count) => count + 1) };
}
