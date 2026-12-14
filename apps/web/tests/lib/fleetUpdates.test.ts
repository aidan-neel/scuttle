import { describe, expect, test } from "bun:test";
import { FleetUpdateOverview } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  failureLabel,
  fleetNotes,
  groupFleetRows,
  noteLabel,
  reconcileDesktopUpdates,
  summarizeFleet,
  THIS_MACHINE,
  updatesTitle,
} from "../../src/lib/fleetUpdates.ts";

const decode = Schema.decodeUnknownSync(FleetUpdateOverview);
const CHECKED_AT = "2026-12-10T12:00:00.000Z";

type RawItem = { readonly id: string; readonly state: string } & Record<string, unknown>;

const scuttle = (state: string, extra: Record<string, unknown> = {}): RawItem => ({
  id: "scuttle",
  kind: "scuttle",
  name: "Scuttle",
  latestVersion: "0.19.0",
  state,
  ...extra,
});

const claude = (state: string, extra: Record<string, unknown> = {}): RawItem => ({
  id: "claude",
  kind: "provider",
  providerKind: "claude",
  name: "Claude Code",
  latestVersion: "2.2.0",
  state,
  ...extra,
});

const report = (items: ReadonlyArray<RawItem>, run?: Record<string, unknown>) => ({
  checkedAt: CHECKED_AT,
  items,
  ...(run === undefined ? {} : { run }),
});

const machine = (name: string, extra: Record<string, unknown> = {}) => ({
  id: `env-${name}`,
  name,
  hostname: `${name}.local`,
  os: "linux",
  arch: "x64",
  scuttleVersion: "0.18.0",
  status: "online",
  localServer: "up",
  lastSeenAt: CHECKED_AT,
  createdAt: CHECKED_AT,
  ...extra,
});

const fleet = (
  local: ReadonlyArray<RawItem>,
  environments: ReadonlyArray<Record<string, unknown>> = [],
  extra: Record<string, unknown> = {},
) =>
  decode({
    local: report(local),
    installApp: false,
    remote: { kind: "ready", environments },
    ...extra,
  });

const RUNNING = { requestId: "req-1", phase: "running", startedAt: CHECKED_AT };

describe("groupFleetRows", () => {
  test("merges one item behind on several machines into one row with every machine", () => {
    const rows = groupFleetRows(
      fleet(
        [claude("available"), scuttle("available")],
        [machine("homelab", { updates: report([scuttle("available")]) })],
      ),
    );

    expect(rows.map((row) => [row.item.name, row.machines])).toEqual([
      ["Scuttle", [THIS_MACHINE, "homelab"]],
      ["Claude Code", [THIS_MACHINE]],
    ]);
  });

  test("keeps the worst state and the first failure across machines", () => {
    const [row] = groupFleetRows(
      fleet(
        [claude("updated")],
        [machine("homelab", { updates: report([claude("failed", { message: "npm exited 1" })]) })],
      ),
    );

    expect(row?.state).toBe("failed");
    expect(row?.failure).toEqual({ machine: "homelab", message: "npm exited 1" });
    expect(row?.failure === undefined ? "" : failureLabel(row.failure)).toBe(
      "homelab: npm exited 1",
    );
  });

  test("ignores remote machines when the account is signed out", () => {
    const overview = decode({
      local: report([claude("available")]),
      installApp: false,
      remote: { kind: "signed-out" },
    });

    expect(groupFleetRows(overview).map((row) => row.machines)).toEqual([[THIS_MACHINE]]);
  });
});

describe("fleetNotes", () => {
  test("flags an old build and an offline machine that still has work", () => {
    const notes = fleetNotes(
      fleet(
        [],
        [
          machine("studio-mac"),
          machine("homelab", { status: "offline", updates: report([claude("available")]) }),
          machine("idle-box", { status: "offline", updates: report([]) }),
        ],
      ),
    );

    expect(notes.map(noteLabel)).toEqual([
      "studio-mac updates remotely after it updates once",
      "Waiting for homelab to come online",
    ]);
  });
});

describe("summarizeFleet", () => {
  test("respects the native updater without hiding provider or remote app updates", () => {
    const input = fleet(
      [scuttle("available"), claude("available")],
      [machine("studio", { updates: report([scuttle("available")]) })],
      { installApp: true },
    );
    for (const status of ["unsupported", "up-to-date"] as const) {
      const result = reconcileDesktopUpdates(input, {
        status,
        currentVersion: "0.19.0",
        channel: "stable",
        canAutoUpdate: false,
      });
      expect(result.installApp).toBe(false);
      expect(groupFleetRows(result).map((row) => [row.item.id, row.machines])).toEqual([
        ["scuttle", ["studio"]],
        ["claude", [THIS_MACHINE]],
      ]);
    }
    expect(reconcileDesktopUpdates(input, null)).toBe(input);
  });

  test("keeps installApp when native up-to-date state is older than the server check", () => {
    const input = fleet([scuttle("available", { latestVersion: "0.20.0" })], [], {
      installApp: true,
    });
    const stale = reconcileDesktopUpdates(input, {
      status: "up-to-date",
      currentVersion: "0.19.0",
      channel: "stable",
      canAutoUpdate: true,
      checkedAt: "2026-12-10T09:00:00.000Z",
    });

    expect(stale.installApp).toBe(true);
    expect(stale.local.items).toHaveLength(1);

    const fresh = reconcileDesktopUpdates(input, {
      status: "up-to-date",
      currentVersion: "0.19.0",
      channel: "stable",
      canAutoUpdate: true,
      checkedAt: CHECKED_AT,
    });

    expect(fresh.installApp).toBe(false);
    expect(fresh.local.items).toHaveLength(0);
  });

  test("counts distinct items that need action, not machines", () => {
    const summary = summarizeFleet(
      fleet(
        [scuttle("available"), claude("available")],
        [machine("homelab", { updates: report([scuttle("available"), claude("manual")]) })],
      ),
    );

    expect(summary.count).toBe(2);
    expect(summary.badge).toEqual({ kind: "attention", count: 2 });
    expect(updatesTitle(summary)).toBe("2 updates");
    expect(summary.canUpdate).toBe(true);
  });

  test("shows an idle badge and an up-to-date title with nothing to update", () => {
    const summary = summarizeFleet(fleet([]));

    expect(summary.badge).toEqual({ kind: "idle" });
    expect(updatesTitle(summary)).toBe("Up to date");
    expect(summary.canUpdate).toBe(false);
  });

  test("reports progress and what is updating while a run is going", () => {
    const overview = decode({
      local: report([scuttle("updated"), claude("updating")], RUNNING),
      installApp: false,
      remote: { kind: "ready", environments: [] },
    });
    const summary = summarizeFleet(overview);

    expect(summary.badge).toEqual({
      kind: "running",
      progress: 0.5,
      activity: "Updating Claude Code",
    });
    expect(summary.settled).toBe(1);
    expect(summary.done).toEqual(["Scuttle"]);
    expect(summary.canUpdate).toBe(false);
  });

  test("treats a pending request on an online machine as running, but not on an offline one", () => {
    const pendingUpdate = { id: "req-1", requestedAt: CHECKED_AT };
    const online = fleet([], [machine("homelab", { updates: report([]), pendingUpdate })]);
    const offline = fleet(
      [],
      [machine("homelab", { status: "offline", updates: report([]), pendingUpdate })],
    );

    expect(summarizeFleet(online).running).toBe(true);
    expect(summarizeFleet(offline).running).toBe(false);
    expect(fleetNotes(offline).map(noteLabel)).toEqual(["Waiting for homelab to come online"]);
  });

  test("asks for a restart when this machine needs one and no run is going", () => {
    const summary = summarizeFleet(fleet([scuttle("restart-required")]));

    expect(summary.badge).toEqual({ kind: "restart" });
  });

  test("ignores a restart a remote machine needs", () => {
    const summary = summarizeFleet(
      fleet([], [machine("homelab", { updates: report([scuttle("restart-required")]) })]),
    );

    expect(summary.badge).toEqual({ kind: "attention", count: 1 });
  });
});
