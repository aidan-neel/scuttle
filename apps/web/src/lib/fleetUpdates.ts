import type {
  DesktopUpdateState,
  EnvironmentUpdateItem,
  EnvironmentUpdateItemState,
  FleetUpdateOverview,
  LinkedEnvironment,
} from "@scuttle/contracts";

export const THIS_MACHINE = "This machine";

const isDesktopUpToDateAuthoritative = (
  overview: FleetUpdateOverview,
  desktop: DesktopUpdateState,
): boolean => {
  const localScuttle = overview.local.items.find((item) => item.kind === "scuttle");
  if (localScuttle === undefined) return true;
  if (
    localScuttle.latestVersion !== undefined &&
    desktop.currentVersion === localScuttle.latestVersion
  ) {
    return true;
  }
  if (desktop.checkedAt === undefined) return false;

  return desktop.checkedAt >= overview.local.checkedAt;
};

export const reconcileDesktopUpdates = (
  overview: FleetUpdateOverview,
  desktop: DesktopUpdateState | null,
): FleetUpdateOverview => {
  const suppress =
    desktop?.status === "unsupported" ||
    (desktop?.status === "up-to-date" && isDesktopUpToDateAuthoritative(overview, desktop));
  if (!suppress) return overview;
  return {
    ...overview,
    installApp: false,
    local: {
      ...overview.local,
      items: overview.local.items.filter((item) => item.kind !== "scuttle"),
    },
  };
};

export interface FleetFailure {
  readonly machine: string;
  readonly message: string;
}

export interface FleetUpdateRow {
  readonly item: EnvironmentUpdateItem;
  readonly state: EnvironmentUpdateItemState;
  readonly machines: ReadonlyArray<string>;
  readonly latestVersion: string | undefined;
  readonly failure: FleetFailure | undefined;
}

export type FleetNote =
  | { readonly kind: "offline"; readonly machine: string }
  | { readonly kind: "old-build"; readonly machine: string };

export type FleetBadge =
  | { readonly kind: "idle" }
  | { readonly kind: "attention"; readonly count: number }
  | { readonly kind: "running"; readonly progress: number; readonly activity: string }
  | { readonly kind: "restart" };

export interface FleetSummary {
  readonly rows: ReadonlyArray<FleetUpdateRow>;
  readonly notes: ReadonlyArray<FleetNote>;
  readonly count: number;
  readonly running: boolean;
  readonly badge: FleetBadge;
  readonly settled: number;
  readonly done: ReadonlyArray<string>;
  readonly canUpdate: boolean;
}

const STATE_RANK: Record<EnvironmentUpdateItemState, number> = {
  updated: 0,
  manual: 1,
  available: 2,
  updating: 3,
  "restart-required": 4,
  failed: 5,
};

const SETTLED: ReadonlySet<EnvironmentUpdateItemState> = new Set([
  "updated",
  "manual",
  "restart-required",
  "failed",
]);

const needsAction = (item: EnvironmentUpdateItem) => item.state !== "updated";

export const remoteEnvironments = (
  overview: FleetUpdateOverview,
): ReadonlyArray<LinkedEnvironment> =>
  overview.remote.kind === "ready" ? overview.remote.environments : [];

const failureOf = (item: EnvironmentUpdateItem, machine: string): FleetFailure | undefined =>
  item.state === "failed" ? { machine, message: item.message ?? "Update failed." } : undefined;

const mergeRow = (
  row: FleetUpdateRow | undefined,
  item: EnvironmentUpdateItem,
  machine: string,
): FleetUpdateRow => {
  if (row === undefined) {
    return {
      item,
      state: item.state,
      machines: [machine],
      latestVersion: item.latestVersion,
      failure: failureOf(item, machine),
    };
  }

  const worse = STATE_RANK[item.state] > STATE_RANK[row.state];

  return {
    item: worse ? item : row.item,
    state: worse ? item.state : row.state,
    machines: row.machines.includes(machine) ? row.machines : [...row.machines, machine],
    latestVersion: worse ? item.latestVersion : row.latestVersion,
    failure: row.failure ?? failureOf(item, machine),
  };
};

export const groupFleetRows = (overview: FleetUpdateOverview): ReadonlyArray<FleetUpdateRow> => {
  const reports = [
    { machine: THIS_MACHINE, items: overview.local.items },
    ...remoteEnvironments(overview).map((env) => ({
      machine: env.name,
      items: env.updates?.items ?? [],
    })),
  ];
  const rows = new Map<string, FleetUpdateRow>();
  for (const { machine, items } of reports) {
    for (const item of items) rows.set(item.id, mergeRow(rows.get(item.id), item, machine));
  }

  const all = [...rows.values()];

  return [
    ...all.filter((row) => row.item.kind === "scuttle"),
    ...all.filter((row) => row.item.kind !== "scuttle"),
  ];
};

/**
 * Machines that can't take part in a run yet. A machine without an update report runs a build
 * from before remote updates, so it needs one update by hand first.
 */
export const fleetNotes = (overview: FleetUpdateOverview): ReadonlyArray<FleetNote> =>
  remoteEnvironments(overview).flatMap((env): ReadonlyArray<FleetNote> => {
    if (env.updates === undefined) return [{ kind: "old-build", machine: env.name }];

    const waiting = env.pendingUpdate !== undefined || env.updates.items.some(needsAction);

    return env.status === "offline" && waiting ? [{ kind: "offline", machine: env.name }] : [];
  });

const remoteRunning = (env: LinkedEnvironment) =>
  env.status === "online" &&
  (env.updates?.run?.phase === "running" || env.pendingUpdate !== undefined);

export const isFleetRunning = (overview: FleetUpdateOverview): boolean =>
  overview.local.run?.phase === "running" || remoteEnvironments(overview).some(remoteRunning);

const activityLabel = (rows: ReadonlyArray<FleetUpdateRow>) => {
  const names = rows.filter((row) => row.state === "updating").map((row) => row.item.name);

  return names.length === 0 ? "Starting updates" : `Updating ${names.join(", ")}`;
};

const badgeFor = (
  overview: FleetUpdateOverview,
  rows: ReadonlyArray<FleetUpdateRow>,
  count: number,
  running: boolean,
  settled: number,
): FleetBadge => {
  if (running) {
    const progress = rows.length === 0 ? 0 : settled / rows.length;

    return { kind: "running", progress, activity: activityLabel(rows) };
  }
  if (overview.local.items.some((item) => item.state === "restart-required")) {
    return { kind: "restart" };
  }

  return count > 0 ? { kind: "attention", count } : { kind: "idle" };
};

export const summarizeFleet = (overview: FleetUpdateOverview): FleetSummary => {
  const rows = groupFleetRows(overview);
  const count = rows.filter((row) => row.state !== "updated").length;
  const running = isFleetRunning(overview);
  const settled = rows.filter((row) => SETTLED.has(row.state)).length;

  return {
    rows,
    notes: fleetNotes(overview),
    count,
    running,
    badge: badgeFor(overview, rows, count, running, settled),
    settled,
    done: rows.filter((row) => row.state === "updated").map((row) => row.item.name),
    canUpdate: !running && rows.some((row) => row.state === "available" || row.state === "failed"),
  };
};

export const machineLabel = (machines: ReadonlyArray<string>): string => machines.join(", ");

export const failureLabel = (failure: FleetFailure): string =>
  failure.machine === THIS_MACHINE ? failure.message : `${failure.machine}: ${failure.message}`;

export const noteLabel = (note: FleetNote): string =>
  note.kind === "offline"
    ? `Waiting for ${note.machine} to come online`
    : `${note.machine} updates remotely after it updates once`;

export const updatesTitle = (summary: FleetSummary): string => {
  if (summary.running) return "Updating";
  if (summary.count === 0) return "Up to date";

  return summary.count === 1 ? "1 update" : `${summary.count} updates`;
};

export const checkedLabel = (age: string): string => {
  if (age === "") return "";

  return age === "now" ? "Checked just now" : `Checked ${age} ago`;
};
