import { Popover } from "@base-ui/react/popover";
import { Download as DownloadIcon, Refresh as RefreshIcon } from "@mynaui/icons-react";
import { Suspense, useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { installDesktopUpdate, useUpdateSnapshot } from "@/lib/appUpdate.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { useDesktopAppInstall, useFleetUpdates } from "@/lib/fleetUpdateStore.ts";
import { type FleetBadge, summarizeFleet } from "@/lib/fleetUpdates.ts";
import { retryableLazy } from "@/lib/retryableLazy.ts";
import { cn } from "@/lib/utils";

const UPDATE_TINT = "text-[color-mix(in_oklab,var(--color-primary)_45%,var(--color-fg))]";

const LazyFleetUpdatePanel = retryableLazy(() =>
  import("./FleetUpdatePanel.tsx").then((module) => module.FleetUpdatePanel),
);

const POPUP_CLASS =
  "flex max-h-[min(32rem,var(--available-height))] w-[min(21rem,calc(100vw-1.5rem))] origin-(--transform-origin) flex-col rounded-canvas bg-menu p-1.5 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

const RING_RADIUS = 9.75;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function ProgressRing({ progress }: { readonly progress: number }) {
  const fill = Math.max(0, Math.min(1, progress));

  return (
    <svg aria-hidden viewBox="0 0 22 22" className="size-[1.375rem] -rotate-90">
      <circle
        cx="11"
        cy="11"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2.5"
        className="stroke-fg/12"
      />
      <circle
        cx="11"
        cy="11"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={RING_LENGTH}
        strokeDashoffset={RING_LENGTH * (1 - fill)}
        className="stroke-primary transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none"
      />
    </svg>
  );
}

function RestartButton() {
  const desktopReady = useUpdateSnapshot().desktopState?.status === "ready";
  const restart = () => {
    if (getDesktopBridge() !== null && desktopReady) {
      void installDesktopUpdate().catch(() => undefined);
      return;
    }
    window.location.reload();
  };

  return (
    <Button variant="primary" size="icon" aria-label="Restart to finish updating" onClick={restart}>
      <Icon icon={RefreshIcon} className="size-4" />
    </Button>
  );
}

const triggerLabel = (badge: FleetBadge) => {
  switch (badge.kind) {
    case "attention":
      return badge.count === 1 ? "Updates, 1 available" : `Updates, ${badge.count} available`;
    case "running":
      return `Updates, ${badge.activity}, ${Math.round(badge.progress * 100)}% done`;
    default:
      return "Updates";
  }
};

const tooltipFor = (badge: FleetBadge) => {
  switch (badge.kind) {
    case "attention":
      return badge.count === 1 ? "1 update" : `${badge.count} updates`;
    case "running":
      return badge.activity;
    default:
      return "Updates";
  }
};

export function SidebarUpdateBadge() {
  const load = useFleetUpdates();
  const summary = load.kind === "ready" ? summarizeFleet(load.overview) : undefined;
  const waitingOnTurns = useDesktopAppInstall(
    load.kind === "ready" && load.overview.installApp,
    load.kind === "ready" ? load.overview.local.checkedAt : undefined,
  );
  const [open, setOpen] = useState(false);
  const badge: FleetBadge = summary?.badge ?? { kind: "idle" };
  const lit = badge.kind === "attention" || badge.kind === "running";

  if (badge.kind === "restart") return <RestartButton />;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip content={tooltipFor(badge)}>
        <Popover.Trigger
          aria-label={triggerLabel(badge)}
          className={buttonClass(
            "ghost",
            "icon",
            cn(
              "data-popup-open:bg-(--wash) data-popup-open:text-fg",
              lit && `bg-fg/7 ${UPDATE_TINT}`,
            ),
          )}
        >
          {badge.kind === "running" ? (
            badge.progress === 0 ? (
              <DotSpinner variant="working" label={badge.activity} className="size-5" />
            ) : (
              <ProgressRing progress={badge.progress} />
            )
          ) : (
            <Icon icon={DownloadIcon} className="size-4" />
          )}
          {badge.kind === "attention" && (
            <span
              aria-hidden
              className="absolute top-px right-px grid h-3.5 min-w-3.5 place-items-center rounded-full bg-primary px-0.5 font-mono text-[0.5625rem] leading-none font-semibold text-on-primary tabular-nums"
            >
              {badge.count > 9 ? "9+" : badge.count}
            </span>
          )}
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="center"
          sideOffset={8}
          collisionPadding={8}
          className="z-50 outline-none"
        >
          <Popover.Popup aria-label="Updates" className={POPUP_CLASS}>
            {open && (
              <Suspense fallback={null}>
                <LazyFleetUpdatePanel
                  load={load}
                  summary={summary}
                  waitingOnTurns={waitingOnTurns}
                  onNavigate={() => setOpen(false)}
                />
              </Suspense>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
