import { Download as DownloadIcon, Refresh as RefreshIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { installDesktopUpdate, useUpdateSnapshot } from "@/lib/appUpdate.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import {
  updateEverywhere,
  useDesktopAppInstall,
  useFleetUpdateActions,
  useFleetUpdates,
} from "@/lib/fleetUpdateStore.ts";
import {
  type FleetBadge,
  type FleetSummary,
  summarizeFleet,
  THIS_MACHINE,
} from "@/lib/fleetUpdates.ts";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";

const UPDATE_TINT = "text-[color-mix(in_oklab,var(--color-primary)_45%,var(--color-fg))]";

const RING_RADIUS = 9.75;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function ProgressRing({ progress }: { readonly progress: number }) {
  const fill = Math.max(0, Math.min(1, progress));
  const software = useSoftwareRenderer();
  const spinnerLength = RING_LENGTH * 0.3;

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
      <circle
        cx="11"
        cy="11"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={`${spinnerLength} ${RING_LENGTH - spinnerLength}`}
        className={cn(
          "origin-center stroke-primary/70",
          !software && "animate-spinner motion-reduce:animate-none",
        )}
        style={{ transformBox: "view-box" }}
      />
    </svg>
  );
}

function RestartButton({ className }: { readonly className: string }) {
  const desktopReady = useUpdateSnapshot().desktopState?.status === "ready";
  const restart = () => {
    if (getDesktopBridge() !== null && desktopReady) {
      void installDesktopUpdate().catch(() => undefined);
      return;
    }
    window.location.reload();
  };

  return (
    <Tooltip content="Restart to finish updating Scuttle">
      <Button
        variant="primary"
        size="icon"
        aria-label="Restart to finish updating Scuttle"
        tooltip={false}
        onClick={restart}
        className={className}
      >
        <Icon icon={RefreshIcon} className="size-4" />
      </Button>
    </Tooltip>
  );
}

const updateTooltip = (summary: FleetSummary, retry: boolean): string => {
  const row = summary.rows[0];
  const version = row?.latestVersion ? ` to v${row.latestVersion}` : "";
  const machines = row?.machines ?? [];
  const verb = retry ? "Retry Scuttle update" : `Update Scuttle${version}`;

  if (machines.length > 1) {
    const order = machines.includes(THIS_MACHINE) ? " (this machine first)" : "";
    return `${verb} across ${machines.length} devices${order}`;
  }
  if (machines.length === 1 && machines[0] !== THIS_MACHINE) {
    return `${verb} on ${machines[0]}`;
  }

  return verb;
};

export function SidebarUpdateBadge({ className }: { readonly className: string }) {
  const load = useFleetUpdates();
  const summary = load.kind === "ready" ? summarizeFleet(load.overview) : undefined;
  const waitingOnTurns = useDesktopAppInstall(
    load.kind === "ready" && load.overview.installApp,
    load.kind === "ready" ? load.overview.local.checkedAt : undefined,
  );
  const { starting, startError } = useFleetUpdateActions();
  const badge: FleetBadge = summary?.badge ?? { kind: "idle" };
  const effectiveBadge: FleetBadge =
    starting && badge.kind !== "running"
      ? { kind: "running", progress: 0, activity: "Updating Scuttle" }
      : badge;

  if (effectiveBadge.kind === "restart") return <RestartButton className={className} />;

  if (effectiveBadge.kind === "running") {
    const label = waitingOnTurns
      ? "Scuttle installs when running turns finish"
      : `${effectiveBadge.activity}…`;

    return (
      <Tooltip content={label}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          tooltip={false}
          disabled
          className={cn("bg-fg/7 disabled:opacity-100", UPDATE_TINT, className)}
        >
          {effectiveBadge.progress === 0 ? (
            <DotSpinner variant="working" label={label} className="size-4" />
          ) : (
            <ProgressRing progress={effectiveBadge.progress} />
          )}
        </Button>
      </Tooltip>
    );
  }

  if (summary === undefined || !summary.canUpdate) return null;

  const retry = startError !== null || summary.rows.some((row) => row.state === "failed");
  const label = updateTooltip(summary, retry);
  const deviceCount = summary.rows[0]?.machines.length ?? 0;

  return (
    <Tooltip content={label}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        tooltip={false}
        onClick={() => void updateEverywhere().catch(() => undefined)}
        className={cn("relative bg-fg/7", UPDATE_TINT, className)}
      >
        <Icon icon={DownloadIcon} className="size-4" />
        {deviceCount > 1 && (
          <span
            aria-hidden
            className="absolute top-px right-px grid h-3.5 min-w-3.5 place-items-center rounded-full bg-primary px-0.5 font-mono text-[0.5625rem] leading-none font-semibold text-on-primary tabular-nums"
          >
            {deviceCount > 9 ? "9+" : deviceCount}
          </span>
        )}
      </Button>
    </Tooltip>
  );
}
