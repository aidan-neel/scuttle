import {
  Check as CheckIcon,
  CloudOff as CloudOffIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
  Servers as ServersIcon,
} from "@mynaui/icons-react";
import { type EnvironmentUpdateItem, ProviderKind } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { ProviderMarkLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ScuttleMark } from "@/components/ui/ScuttleLogo.tsx";
import { installDesktopUpdate, useUpdateSnapshot } from "@/lib/appUpdate.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import {
  checkFleetUpdates,
  type FleetLoad,
  updateEverywhere,
  useFleetUpdateActions,
} from "@/lib/fleetUpdateStore.ts";
import {
  checkedLabel,
  failureLabel,
  type FleetNote,
  type FleetSummary,
  type FleetUpdateRow,
  machineLabel,
  noteLabel,
  updatesTitle,
} from "@/lib/fleetUpdates.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { cn } from "@/lib/utils";

export const UPDATE_TINT = "text-[color-mix(in_oklab,var(--color-primary)_45%,var(--color-fg))]";

const SUBTITLE = "text-[0.6875rem] leading-[0.875rem]";

const isProviderKind = Schema.is(ProviderKind);

function ItemLogo({ item }: { readonly item: EnvironmentUpdateItem }) {
  if (item.kind === "scuttle") return <ScuttleMark className="size-5" />;
  if (item.providerKind === undefined || !isProviderKind(item.providerKind)) {
    return <span aria-hidden className="size-5 shrink-0 rounded-chip bg-fg/8" />;
  }

  return (
    <ProviderMarkLogo
      kind={item.providerKind}
      acpAgentId={item.acpAgentId}
      name={item.name}
      className="size-5 shrink-0"
    />
  );
}

function RowEnd({ row, queued }: { readonly row: FleetUpdateRow; readonly queued: boolean }) {
  switch (row.state) {
    case "updating":
      return (
        <span className={cn("inline-flex min-w-0 items-center gap-1.5", UPDATE_TINT)}>
          <DotSpinner variant="working" label={`Updating ${row.item.name}`} />
          {row.item.message !== undefined && (
            <span title={row.item.message} className="max-w-28 truncate">
              {row.item.message}
            </span>
          )}
        </span>
      );
    case "restart-required":
      return <span className={UPDATE_TINT}>Restart</span>;
    case "updated":
      return (
        <Icon
          icon={CheckIcon}
          label="Updated"
          className="size-4 text-success motion-safe:animate-check-pop"
        />
      );
    case "manual":
      return <span>Manual</span>;
    case "failed":
      return <span className="text-danger">Failed</span>;
    case "available":
      return queued ? <span>Queued</span> : null;
  }
}

function UpdateRow({ row, queued }: { readonly row: FleetUpdateRow; readonly queued: boolean }) {
  const machines = machineLabel(row.machines);
  const failure = row.failure === undefined ? undefined : failureLabel(row.failure);
  const current = row.machines.length === 1 ? row.item.currentVersion : undefined;
  const target = row.latestVersion;
  const active = row.state === "updating";
  const done = row.state === "updated";

  return (
    <li
      className={`rounded-row px-2.5 py-2 transition-colors duration-200 motion-reduce:transition-none ${active ? "bg-primary/8" : ""}`}
    >
      <div className="flex items-center gap-2.5">
        <ItemLogo item={row.item} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-label font-medium text-fg" title={row.item.name}>
              {row.item.name}
            </span>
            {target && (
              <span
                title={target}
                className="max-w-[60%] truncate font-mono text-meta text-fg-muted"
              >
                {!done && current && current !== target && <>{current} → </>}
                <span className={done ? "text-success" : UPDATE_TINT}>{target}</span>
              </span>
            )}
          </div>
          <div
            className={`mt-0.5 flex items-center justify-between gap-2 text-fg-muted ${SUBTITLE}`}
          >
            <span title={machines} className="truncate">
              {machines}
            </span>
            <RowEnd row={row} queued={queued} />
          </div>
        </div>
      </div>
      {failure && (
        <p className="mt-1 pl-[1.875rem] text-meta wrap-anywhere text-danger">{failure}</p>
      )}
    </li>
  );
}

function NoteRow({ note }: { readonly note: FleetNote }) {
  const label = noteLabel(note);

  return (
    <li className="flex min-h-8 items-center gap-2.5 px-2.5 py-1 text-meta text-fg-muted">
      <span className="grid size-5 shrink-0 place-items-center">
        <Icon icon={note.kind === "offline" ? CloudOffIcon : ServersIcon} className="size-4" />
      </span>
      <span title={label} className="line-clamp-2 min-w-0 break-words">
        {label}
      </span>
    </li>
  );
}

function ProgressHeader({ summary }: { readonly summary: FleetSummary | undefined }) {
  const badge = summary?.badge;
  const progress = badge?.kind === "running" ? badge.progress : 0;
  const activity = badge?.kind === "running" ? badge.activity : "Starting updates…";
  const total = summary?.rows.length ?? 0;

  return (
    <div className="mx-2.5 mb-2">
      <div role="status" className="mb-1.5 flex justify-between gap-2 text-meta text-fg-muted">
        <span className="truncate">{activity}</span>
        {summary !== undefined && total > 0 && (
          <span className="shrink-0 tabular-nums">
            {summary.settled} of {total}
          </span>
        )}
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-fg/10" aria-hidden>
        {progress > 0 ? (
          <div
            className="h-full origin-left rounded-full bg-primary motion-safe:transition-transform motion-safe:duration-300"
            style={{ transform: `scaleX(${progress})` }}
          />
        ) : (
          <div className="h-full w-1/3 rounded-full bg-primary/60 motion-safe:animate-pulse motion-reduce:animate-none" />
        )}
      </div>
    </div>
  );
}

function Body({
  summary,
  waitingOnTurns,
  busy,
}: {
  readonly summary: FleetSummary;
  readonly waitingOnTurns: boolean;
  readonly busy: boolean;
}) {
  const empty = summary.rows.length === 0 && summary.notes.length === 0;

  return (
    <>
      {waitingOnTurns && (
        <p role="status" className="px-2.5 pb-1.5 text-meta text-fg-muted">
          Scuttle installs when running turns finish.
        </p>
      )}
      {empty ? (
        <div className="flex items-center gap-2.5 px-2.5 pt-0.5 pb-2 text-meta text-fg-muted">
          <span className="grid size-5 shrink-0 place-items-center">
            <Icon icon={CheckIcon} className="size-4 text-success" />
          </span>
          <span>Everything is up to date.</span>
        </div>
      ) : (
        <ul className="-mx-1.5 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5">
          {summary.rows.map((row) => (
            <UpdateRow key={row.item.id} row={row} queued={busy} />
          ))}
          {summary.notes.map((note) => (
            <NoteRow key={`${note.kind}:${note.machine}`} note={note} />
          ))}
        </ul>
      )}
    </>
  );
}

interface FleetUpdatePanelProps {
  readonly load: FleetLoad;
  readonly summary: FleetSummary | undefined;
  readonly waitingOnTurns: boolean;
}

export function FleetUpdatePanel({ load, summary, waitingOnTurns }: FleetUpdatePanelProps) {
  const { starting, checking, startError } = useFleetUpdateActions();
  const desktopReady = useUpdateSnapshot().desktopState?.status === "ready";
  const checked =
    load.kind === "ready" ? checkedLabel(formatRelativeAge(load.overview.local.checkedAt)) : "";
  const busy = starting || summary?.running === true;
  const title = busy ? "Updating" : summary === undefined ? "Updates" : updatesTitle(summary);
  const retry = startError !== null || summary?.rows.some((row) => row.state === "failed");
  const showUpdate = busy || summary?.canUpdate === true;
  const restartRequired = summary?.badge.kind === "restart";

  const restart = () => {
    if (getDesktopBridge() !== null && desktopReady) {
      void installDesktopUpdate().catch(() => undefined);
      return;
    }
    window.location.reload();
  };

  return (
    <>
      <div className="flex items-center gap-2 pt-2 pr-1.5 pb-1.5 pl-2.5">
        <h2 aria-live="polite" className="min-w-0 flex-1 truncate text-label font-semibold text-fg">
          {title}
        </h2>
        {checked !== "" && <span className="shrink-0 text-meta text-fg-muted">{checked}</span>}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Check for updates"
          disabled={busy || checking}
          onClick={() => void checkFleetUpdates().catch(() => undefined)}
        >
          <Icon
            icon={RefreshIcon}
            className={cn("size-3.5", checking && "motion-safe:animate-spin")}
          />
        </Button>
      </div>
      {load.kind === "loading" && (
        <p className="px-2.5 pt-0.5 pb-2 text-meta text-fg-muted">Checking every machine…</p>
      )}
      {load.kind === "error" && (
        <p role="alert" className="px-2.5 pt-0.5 pb-2 text-meta text-danger">
          {load.message}
        </p>
      )}
      {busy && <ProgressHeader summary={summary} />}
      {summary !== undefined && (
        <Body summary={summary} waitingOnTurns={waitingOnTurns} busy={busy} />
      )}
      {startError !== null && (
        <p role="alert" className="px-2.5 pt-1 text-meta text-danger">
          {startError}
        </p>
      )}
      {restartRequired ? (
        <>
          <div className="mx-1 my-1.5 h-px shrink-0 bg-line" />
          <div className="flex shrink-0 p-1">
            <Button variant="primary" size="dialog" className="flex-1" onClick={restart}>
              <Icon icon={RefreshIcon} className="size-3.5" />
              Restart to finish updating
            </Button>
          </div>
        </>
      ) : showUpdate ? (
        <>
          <div className="mx-1 my-1.5 h-px shrink-0 bg-line" />
          <div className="flex shrink-0 p-1">
            <Button
              variant="primary"
              size="dialog"
              className="flex-1 disabled:opacity-80 data-disabled:opacity-80"
              disabled={busy}
              onClick={() => void updateEverywhere().catch(() => undefined)}
            >
              {busy ? (
                <DotSpinner variant="working" label="Updating" />
              ) : (
                <Icon icon={DownloadIcon} className="size-3.5" />
              )}
              {busy ? "Updating…" : retry ? "Retry updates" : "Update all"}
            </Button>
          </div>
        </>
      ) : null}
    </>
  );
}
