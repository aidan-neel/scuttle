import { describe, expect, test } from "bun:test";
import { FleetUpdateOverview } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  failureLabel,
  fleetNotes,
  groupFleetRows,
  isFleetRunning,
  noteLabel,
  reconcileDesktopUpdates,
  summarizeFleet,
  summarizeUpdateCompletion,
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

describe("reconcileDesktopUpdates", () => {
  const native = { currentVersion: "0.18.0", channel: "stable", canAutoUpdate: true };
  const requested = fleet([scuttle("updating"), claude("manual")], [], { installApp: true });

  test("replaces the server message with rounded download progress and keeps the target", () => {
    const result = reconcileDesktopUpdates(requested, {
      ...native,
      status: "downloading",
      progress: 47.8,
    });

    expect(result.installApp).toBe(true);
    expect(result.local.items).toEqual(
      fleet([
        {
          ...scuttle("updating"),
          currentVersion: native.currentVersion,
          message: "Downloading… 48%",
        },
        claude("manual"),
      ]).local.items,
    );
    expect(
      reconcileDesktopUpdates(fleet([]), { ...native, status: "downloading" }).local.items[0],
    ).toMatchObject({ state: "updating", message: "Downloading update…" });
  });

  test("uses the native target while applying and stops requesting an install", () => {
    const result = reconcileDesktopUpdates(requested, {
      ...native,
      status: "applying",
      latestVersion: "0.20.0",
    });

    expect(result.installApp).toBe(false);
    expect(result.local.items[0]).toMatchObject({
      state: "updating",
      latestVersion: "0.20.0",
      message: "Restarting…",
    });
  });

  test("reports ready as restart-required with a native or default message", () => {
    const result = reconcileDesktopUpdates(requested, { ...native, status: "ready" });

    expect(result.installApp).toBe(false);
    expect(result.local.items[0]).toMatchObject({
      state: "restart-required",
      latestVersion: "0.19.0",
      message: "Restart to finish updating.",
    });
    expect(
      reconcileDesktopUpdates(fleet([]), { ...native, status: "ready", message: "Restart now" })
        .local.items[0]?.message,
    ).toBe("Restart now");
  });

  test("reports errors only for an existing app item or requested install", () => {
    const empty = fleet([]);
    const error = { ...native, status: "error" } as const;
    expect(reconcileDesktopUpdates(empty, error)).toBe(empty);

    const result = reconcileDesktopUpdates({ ...empty, installApp: true }, error);
    expect(result.installApp).toBe(false);
    expect(result.local.items[0]).toMatchObject({ state: "failed", message: "Update failed." });

    const existing = reconcileDesktopUpdates(fleet([scuttle("available")]), {
      ...error,
      message: "No space",
    });
    expect(existing.local.items[0]).toMatchObject({ state: "failed", message: "No space" });
  });

  test("adds an available native update only when missing", () => {
    const available = { ...native, status: "available", latestVersion: "0.20.0" } as const;
    expect(reconcileDesktopUpdates(requested, available)).toBe(requested);
    expect(reconcileDesktopUpdates(fleet([]), available).local.items).toEqual(
      fleet([
        scuttle("available", {
          name: "Scuttle desktop app",
          currentVersion: native.currentVersion,
          latestVersion: "0.20.0",
        }),
      ]).local.items,
    );
  });
});

test("updating items keep local and online remote runs active without a running phase", () => {
  const updates = report([claude("updating")]);
  expect(isFleetRunning(fleet([scuttle("updating")]))).toBe(true);
  expect(isFleetRunning(fleet([], [machine("studio", { updates })]))).toBe(true);
  expect(isFleetRunning(fleet([], [machine("studio", { updates, status: "offline" })]))).toBe(
    false,
  );
});

describe("summarizeUpdateCompletion", () => {
  const running = summarizeFleet(fleet([scuttle("updating")]));
  const completion = (...items: RawItem[]) =>
    summarizeUpdateCompletion(running, summarizeFleet(fleet(items)));
  const extra = claude("updated", { id: "other", name: "Other" });

  test("only announces a running to stopped transition with a result", () => {
    const idle = summarizeFleet(fleet([]));
    expect(summarizeUpdateCompletion(idle, idle)).toBeNull();
    expect(summarizeUpdateCompletion(idle, running)).toBeNull();
    expect(summarizeUpdateCompletion(running, running)).toBeNull();
    expect(completion(claude("available"))).toBeNull();
  });

  test("prioritizes restart, then failures over successful details", () => {
    const restart = scuttle("restart-required");
    const result = completion(restart);
    expect(result).toMatchObject({ tone: "restart", title: "Restart to finish updating" });
    expect(result?.detail).toBeUndefined();
    expect(completion(restart, claude("failed"), extra)?.detail).toBe("1 failed");
    expect(completion(restart, claude("updated"))?.detail).toBe("1 updated");
  });

  test("names a single failure and its machine", () => {
    const updates = report([claude("failed", { message: "Permission denied" })]);
    const next = summarizeFleet(fleet([scuttle("updated")], [machine("studio", { updates })]));
    expect(summarizeUpdateCompletion(running, next)).toMatchObject({
      tone: "error",
      title: "Claude Code failed to update",
      detail: "studio: Permission denied",
    });
  });

  test("falls back to the successful count when a failed row has no reason", () => {
    const next = summarizeFleet(fleet([scuttle("failed"), claude("updated")]));
    const rows = next.rows.map((row) => ({ ...row, failure: undefined }));

    expect(summarizeUpdateCompletion(running, { ...next, rows })?.detail).toBe("1 updated");
  });

  test("counts multiple failures and mentions successful updates when present", () => {
    const failed = [scuttle("failed"), claude("failed")];
    expect(completion(...failed, extra)).toMatchObject({
      tone: "error",
      title: "2 updates failed",
      detail: "1 updated",
    });
    expect(completion(...failed)?.detail).toBeUndefined();
  });

  test("shows a single version or falls back to the name", () => {
    const result = completion(claude("updated"));
    expect(result).toMatchObject({
      tone: "success",
      title: "Claude Code updated",
      detail: "v2.2.0",
    });
    expect(result?.id).toBeString();
    expect(completion(claude("updated"))?.id).toBe(result?.id);
    const unversioned = completion({
      id: "provider",
      name: "Provider",
      kind: "provider",
      state: "updated",
    });
    expect(unversioned?.detail).toBe("Provider");
  });

  test("lists up to three successful names and counts larger runs", () => {
    const three = [scuttle("updated"), claude("updated"), extra];
    expect(completion(...three)).toMatchObject({
      tone: "success",
      title: "3 updates installed",
      detail: "Scuttle, Claude Code, Other",
    });
    expect(completion(...three, claude("updated", { id: "four" }))?.detail).toBeUndefined();
  });

  test("announces convergence when the final report is empty", () => {
    expect(completion()).toMatchObject({
      tone: "success",
      title: "Updates installed",
      detail: "Everything is up to date.",
    });
  });
});
