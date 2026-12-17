import { Popover } from "@base-ui/react/popover";
import { Check as CheckIcon, Minimize as MinimizeIcon } from "@mynaui/icons-react";
import { maxCompactAtTokens } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { LazyCompactAtDialog } from "@/components/shell/lazyDialogs.ts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ContextSegments } from "./ContextSegments.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { useCompactAtOverride, writeCompactAtOverride } from "@/components/settings/preferences.ts";
import { useComposerReturnFocus } from "@/lib/composerFocus.ts";
import { cn } from "@/lib/utils";
import { clampCompactAt, type ComposerContextUsage, formatTokens } from "./contextUsage.ts";

const RING_RADIUS = 8;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const SAVED_FLASH_MS = 1000;

const percentOf = (part: number, whole: number) =>
  whole <= 0 ? 0 : Math.min(100, (part / whole) * 100);

interface ComposerContextPopoverProps {
  readonly usage: ComposerContextUsage;
  readonly compacting?: boolean | undefined;
  readonly threadCompactAtTokens?: number | undefined;
  readonly onCompactAtChange?: ((tokens: number | null) => Promise<void> | void) | undefined;
}

export function ComposerContextPopover({
  usage,
  compacting = false,
  threadCompactAtTokens,
  onCompactAtChange,
}: ComposerContextPopoverProps) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const finalFocus = useComposerReturnFocus(popupRef);
  const defaultOverride = useCompactAtOverride(usage.windowTokens);
  const defaultTokens =
    defaultOverride !== null
      ? clampCompactAt(defaultOverride, usage.windowTokens)
      : usage.compactAtTokens;
  const hasThreadOverride = threadCompactAtTokens !== undefined && threadCompactAtTokens > 0;
  const maxAllowed = maxCompactAtTokens(usage.windowTokens);
  const configuredTokens = hasThreadOverride ? threadCompactAtTokens : defaultOverride;
  const compactAtTokens = hasThreadOverride
    ? clampCompactAt(threadCompactAtTokens, usage.windowTokens)
    : defaultTokens;
  const cappedFromConfigured =
    configuredTokens !== null && configuredTokens > maxAllowed ? configuredTokens : null;

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [savedFlash, setSavedFlash] = useState(0);

  useEffect(() => {
    if (savedFlash === 0) return;
    const timer = window.setTimeout(() => setSavedFlash(0), SAVED_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [savedFlash]);

  const percent = percentOf(usage.usedTokens, compactAtTokens);
  const pastBudget = usage.usedTokens >= compactAtTokens;
  const summary = `${formatTokens(usage.usedTokens)} / ${formatTokens(compactAtTokens)} used (${Math.round(percent)}%)`;

  const handleSaveThread = async (tokens: number | null) => {
    if (!onCompactAtChange) {
      writeCompactAtOverride(usage.windowTokens, tokens === usage.compactAtTokens ? null : tokens);
      return;
    }
    const resolved = tokens === null ? (defaultOverride !== null ? defaultTokens : null) : tokens;
    await onCompactAtChange(resolved === usage.compactAtTokens ? null : resolved);
  };

  const handleSaveDefault = async (tokens: number) => {
    const isBuiltIn = tokens === usage.compactAtTokens;
    writeCompactAtOverride(usage.windowTokens, isBuiltIn ? null : tokens);
    if (onCompactAtChange) {
      await onCompactAtChange(isBuiltIn ? null : tokens);
    }
  };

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
          className="relative flex size-6 cursor-pointer items-center justify-center rounded-chip outline-none transition-[background-color,box-shadow] duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus"
        >
          {compacting ? (
            <DotSpinner
              variant="working"
              label="Compacting context"
              className="size-3.5 text-fg-secondary"
            />
          ) : (
            <>
              <Icon
                icon={CheckIcon}
                className={cn(
                  "absolute size-3.5 text-success transition-[opacity,scale] duration-200 ease-out-quint",
                  savedFlash === 0 ? "scale-50 opacity-0" : "scale-100 opacity-100",
                )}
              />
              <svg
                viewBox="0 0 20 20"
                className={cn(
                  "size-4 -rotate-90 transition-[opacity,scale] duration-200 ease-out-quint",
                  savedFlash !== 0 && "scale-75 opacity-0",
                )}
                aria-hidden
              >
                <circle
                  cx="10"
                  cy="10"
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth="2.3"
                  className="stroke-edge-strong"
                />
                <circle
                  cx="10"
                  cy="10"
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={RING_CIRCUMFERENCE * (1 - percent / 100)}
                  className={cn(
                    "transition-[stroke-dashoffset] duration-300 ease-out",
                    pastBudget ? "stroke-warning" : "stroke-fg-muted",
                  )}
                />
              </svg>
            </>
          )}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="top" align="end" sideOffset={8} className="z-50 outline-none">
            <Popover.Popup
              ref={popupRef}
              aria-label="Context window"
              finalFocus={finalFocus}
              className="w-[min(19rem,calc(100vw-1.5rem))] origin-(--transform-origin) rounded-card bg-menu p-3 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-body font-medium text-fg">Context</span>
                <span className="text-label tabular-nums text-fg-muted">{summary}</span>
              </div>
              {compacting && (
                <div
                  data-context-popover-compacting=""
                  className="mt-2 flex items-center gap-1.5 rounded-control bg-fg/6 px-2 py-1 text-meta font-medium text-fg-secondary"
                >
                  <Icon icon={MinimizeIcon} className="size-3.5 shrink-0" />
                  <span>Compacting context…</span>
                </div>
              )}
              <ContextSegments segments={usage.segments} budgetTokens={compactAtTokens} />
              <div className="mt-2.5 rounded-control shadow-[inset_0_0_0_1px_var(--color-edge)]">
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => {
                    setPopoverOpen(false);
                    setDialogOpen(true);
                  }}
                  aria-label={`Compact at ${formatTokens(compactAtTokens)} of ${formatTokens(usage.windowTokens)}`}
                  className="flex h-8 w-full cursor-pointer items-center justify-between rounded-control px-2.5 text-label outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-focus"
                >
                  <span className="text-fg-secondary">Compact at</span>
                  <span className="tabular-nums">
                    <span className="font-medium text-fg">{formatTokens(compactAtTokens)}</span>
                    <span className="text-fg-muted"> / {formatTokens(usage.windowTokens)}</span>
                  </span>
                </button>
              </div>
              {cappedFromConfigured !== null && (
                <p data-context-capped="" className="mt-2 text-meta text-fg-muted tabular-nums">
                  Set to {formatTokens(cappedFromConfigured)}, capped at 80% of{" "}
                  {formatTokens(usage.windowTokens)} window.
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
          currentTokens={compactAtTokens}
          defaultTokens={defaultTokens}
          windowTokens={usage.windowTokens}
          hasThreadOverride={hasThreadOverride}
          supportsThreadScope={onCompactAtChange !== undefined}
          onSaveThread={handleSaveThread}
          onSaveDefault={handleSaveDefault}
          onSaved={() => setSavedFlash((count) => count + 1)}
        />
      </LazyMount>
    </>
  );
}
