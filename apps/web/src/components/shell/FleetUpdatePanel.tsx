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

function RowEnd({ row }: { readonly row: FleetUpdateRow }) {
  const version = row.latestVersion;
  switch (row.state) {
    case "updating":
      return <span className="shrink-0 text-meta text-fg-muted">Updating…</span>;
    case "restart-required":
      return <span className={`shrink-0 text-meta ${UPDATE_TINT}`}>Restart</span>;
    case "updated":
      return (
        <span className="flex max-w-[40%] shrink-0 items-center gap-1 font-mono text-meta text-fg-muted">
          <Icon icon={CheckIcon} label="Updated" className="size-3.5 shrink-0 text-success" />
          <span title={version} className="truncate">
            {version}
          </span>
        </span>
      );
    default:
      return version === undefined ? null : (
        <span
          title={version}
          className={`max-w-[40%] shrink-0 truncate font-mono text-meta ${UPDATE_TINT}`}
        >
          {version}
        </span>
      );
  }
}

function UpdateRow({ row }: { readonly row: FleetUpdateRow }) {
  const machines = machineLabel(row.machines);
  const failure = row.failure === undefined ? undefined : failureLabel(row.failure);

  return (
    <li className="flex min-h-10 items-center gap-2.5 rounded-row px-2.5 py-1">
      <ItemLogo item={row.item} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-label text-fg">{row.item.name}</span>
        {failure === undefined ? (
          <span title={machines} className={`truncate text-fg-muted ${SUBTITLE}`}>
            {machines}
          </span>
        ) : (
          <span title={failure} className={`line-clamp-2 break-words text-danger ${SUBTITLE}`}>
            {failure}
          </span>
        )}
      </div>
      <RowEnd row={row} />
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

const statusLines = (summary: FleetSummary, waitingOnTurns: boolean) => [
  ...(summary.done.length > 0 ? [`Done: ${summary.done.join(", ")}`] : []),
  ...(waitingOnTurns ? ["Scuttle installs when running turns finish"] : []),
];

function Body({ summary, waitingOnTurns }: { summary: FleetSummary; waitingOnTurns: boolean }) {
  const lines = statusLines(summary, waitingOnTurns);
  const empty = summary.rows.length === 0 && summary.notes.length === 0;

  return (
    <>
      {lines.length > 0 && (
        <p role="status" className="px-2.5 pb-1.5 text-meta text-fg-muted">
          {lines.join(". ")}
        </p>
      )}
      {empty ? (
        <p className="px-2.5 pt-0.5 pb-2 text-meta text-fg-muted">
          Scuttle and every provider are up to date.
        </p>
      ) : (
        <ul className="-mx-1.5 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5">
          {summary.rows.map((row) => (
            <UpdateRow key={row.item.id} row={row} />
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
        <h2 className="min-w-0 flex-1 truncate text-label font-semibold text-fg">{title}</h2>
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
            className="flex-1"
            disabled={busy}
            onClick={() => void updateAll()}
          >
            <Icon icon={DownloadIcon} className="size-3.5" />
            {busy ? "Updating…" : "Update all"}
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
