import {
  Check as CheckIcon,
  CloudOff as CloudOffIcon,
  Download as DownloadIcon,
  Servers as ServersIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { type EnvironmentUpdateItem, ProviderKind } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { ProviderMarkLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ScuttleMark } from "@/components/ui/ScuttleLogo.tsx";
import { type FleetLoad, updateEverywhere } from "@/lib/fleetUpdateStore.ts";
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

export const UPDATE_TINT = "text-[color-mix(in_oklab,var(--color-primary)_45%,var(--color-fg))]";

const SUBTITLE = "text-[0.6875rem] leading-[0.875rem]";

const isProviderKind = Schema.is(ProviderKind);

type UpdateRequest =
  | { readonly kind: "idle" }
  | { readonly kind: "pending" }
  | { readonly kind: "failed"; readonly message: string };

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
        <span className={UPDATE_TINT}>
          <DotSpinner variant="working" label={`Updating ${row.item.name}`} />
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

function Body({ summary, waitingOnTurns }: { summary: FleetSummary; waitingOnTurns: boolean }) {
  const empty = summary.rows.length === 0 && summary.notes.length === 0;
  const badge = summary.badge;
  return (
    <>
      {badge.kind === "running" && summary.rows.length > 0 && (
        <div className="mx-2.5 mb-2">
          <div role="status" className="mb-1.5 flex justify-between gap-2 text-meta text-fg-muted">
            <span className="truncate">{badge.activity}</span>
            <span className="shrink-0 tabular-nums">
              {summary.settled} of {summary.rows.length}
            </span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-fg/10" aria-hidden>
            <div
              className="h-full origin-left rounded-full bg-primary motion-safe:transition-transform motion-safe:duration-300"
              style={{ transform: `scaleX(${badge.progress})` }}
            />
          </div>
        </div>
      )}
      {waitingOnTurns && (
        <p role="status" className="px-2.5 pb-1.5 text-meta text-fg-muted">
          Scuttle installs when running turns finish.
        </p>
      )}
      {empty ? (
        <p className="px-2.5 pt-0.5 pb-2 text-meta text-fg-muted">
          Scuttle and every provider are up to date.
        </p>
      ) : (
        <ul className="-mx-1.5 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5">
          {summary.rows.map((row) => (
            <UpdateRow key={row.item.id} row={row} queued={summary.running} />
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
  readonly onNavigate: () => void;
}

export function FleetUpdatePanel({
  load,
  summary,
  waitingOnTurns,
  onNavigate,
}: FleetUpdatePanelProps) {
  const [request, setRequest] = useState<UpdateRequest>({ kind: "idle" });
  const checked =
    load.kind === "ready" ? checkedLabel(formatRelativeAge(load.overview.local.checkedAt)) : "";
  const title = summary === undefined ? "Updates" : updatesTitle(summary);
  const busy = request.kind === "pending" || summary?.running === true;
  const retry = request.kind === "failed" || summary?.rows.some((row) => row.state === "failed");
  const showUpdate = busy || summary?.canUpdate === true;

  const updateAll = async () => {
    setRequest({ kind: "pending" });
    try {
      await updateEverywhere();
      setRequest({ kind: "idle" });
    } catch (error) {
      setRequest({ kind: "failed", message: describeApiError(error, "Couldn’t start updates.") });
    }
  };

  return (
    <>
      <div className="flex items-baseline gap-2 pt-2 pr-2 pb-1.5 pl-2.5">
        <h2 aria-live="polite" className="min-w-0 flex-1 truncate text-label font-semibold text-fg">
          {title}
        </h2>
        {checked !== "" && <span className="shrink-0 text-meta text-fg-muted">{checked}</span>}
      </div>
      {load.kind === "loading" && (
        <p className="px-2.5 pt-0.5 pb-2 text-meta text-fg-muted">Checking every machine…</p>
      )}
      {load.kind === "error" && (
        <p role="alert" className="px-2.5 pt-0.5 pb-2 text-meta text-danger">
          {load.message}
        </p>
      )}
      {summary !== undefined && <Body summary={summary} waitingOnTurns={waitingOnTurns} />}
      {request.kind === "failed" && (
        <p role="alert" className="px-2.5 pt-1 text-meta text-danger">
          {request.message}
        </p>
      )}
      <div className="mx-1 my-1.5 h-px shrink-0 bg-line" />
      <div className="flex shrink-0 gap-1.5 p-1">
        {showUpdate && (
          <Button
            variant="primary"
            size="dialog"
            className="flex-1 disabled:opacity-80 data-disabled:opacity-80"
            disabled={busy}
            onClick={() => void updateAll()}
          >
            {busy ? (
              <DotSpinner variant="working" label="Updating" />
            ) : (
              <Icon icon={DownloadIcon} className="size-3.5" />
            )}
            {busy ? "Updating…" : retry ? "Retry updates" : "Update all"}
          </Button>
        )}
        <Link
          to="/settings/$section"
          params={{ section: "updates" }}
          tabIndex={0}
          onClick={onNavigate}
          className={buttonClass("ghost", "dialog", showUpdate ? undefined : "flex-1")}
        >
          Details
        </Link>
      </div>
    </>
  );
}
