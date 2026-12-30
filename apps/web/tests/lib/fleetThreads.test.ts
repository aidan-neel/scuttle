import { describe, expect, test } from "bun:test";
import {
  EnvironmentId,
  type FleetEnvironment,
  type LinkedEnvironment,
  type Thread,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { hasTransportRoute, wantsRemoteWorkspace } from "../../src/lib/fleet.tsx";
import {
  buildUnifiedThreads,
  makeCloudHostResolver,
  resolveThreadTarget,
  type UnifiedThreadInput,
} from "../../src/lib/useFleetThreads.ts";
import {
  createInitialWorkspaceState,
  type WorkspaceState,
} from "../../src/lib/workspaceReducer.ts";
import { createWorkspaceController } from "../../src/lib/workspaceController.ts";
import { cloudThread } from "../support/cloudFleetFixtures.ts";
import { makeDelegation, makeThread } from "../support/workspaceFixtures.ts";

const environment = { id: EnvironmentId.make("env_b"), name: "B" };
const third = { id: EnvironmentId.make("env_c"), name: "C" };
const self = { id: EnvironmentId.make("env_a"), name: "This machine" };

const localController = () => createWorkspaceController({ kind: "local" });
const remoteController = (binding: { id: ReturnType<typeof EnvironmentId.make>; name: string }) =>
  createWorkspaceController({
    kind: "remote",
    environmentId: binding.id,
    environmentName: binding.name,
  });

const state = (overrides: Partial<WorkspaceState> = {}): WorkspaceState => ({
  ...createInitialWorkspaceState(),
  loading: false,
  ...overrides,
});

const linked = (
  id: string,
  name: string,
  status: LinkedEnvironment["status"],
  connectionKind: "idle" | "connecting" = "idle",
): FleetEnvironment => {
  const env: LinkedEnvironment = {
    id: EnvironmentId.make(id),
    name,
    hostname: `${id}.local`,
    os: "linux",
    arch: "x64",
    scuttleVersion: "0.2.0",
    status,
    localServer: "up",
    lastSeenAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
  };

  return { environment: env, isSelf: false, connection: { kind: connectionKind } };
};

const threadInput = (
  localThreads: readonly Thread[],
  remotes: readonly { binding: typeof environment; threads: readonly Thread[] }[],
  extras: Partial<UnifiedThreadInput> = {},
): UnifiedThreadInput => ({
  local: { controller: localController(), state: state({ threads: localThreads }) },
  remotes: remotes.map(({ binding, threads }) => ({
    environment: binding,
    controller: remoteController(binding),
    state: state({ threads }),
  })),
  cloudAgents: [],
  cloudThreads: [],
  selfId: String(self.id),
  resolveCloudHost: makeCloudHostResolver([], String(self.id)),
  ...extras,
});

describe("buildUnifiedThreads", () => {
  test("the live remote thread replaces its local pointer while identical IDs on other machines survive", () => {
    const pointer = makeThread("pointer", {
      environment,
      remoteThreadId: ThreadId.make("remote_t1"),
    });
    const remote = makeThread("remote_t1", { title: "Latest title" });
    const local = makeThread("remote_t1");
    const rows = buildUnifiedThreads(
      threadInput(
        [pointer, local],
        [
          { binding: environment, threads: [remote] },
          { binding: third, threads: [makeThread("remote_t1")] },
        ],
      ),
    );

    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.environment?.id === environment.id)?.thread).toBe(remote);
    expect(rows.find((row) => row.environment?.id === third.id)).toBeDefined();
    expect(rows.find((row) => row.kind === "live" && row.location === "local")?.thread).toBe(local);
  });

  test("live threads and cloud copies win over a stale local pointer", () => {
    const pointer = makeThread("pointer", {
      environment,
      remoteThreadId: ThreadId.make(cloudThread.id),
    });

    const cloudOnly = buildUnifiedThreads(
      threadInput([pointer], [], {
        cloudThreads: [cloudThread],
        resolveCloudHost: makeCloudHostResolver(
          [linked("env_sleep", "Studio Mac", "offline")],
          String(self.id),
        ),
      }),
    );
    expect(cloudOnly).toHaveLength(1);
    expect(cloudOnly[0]?.kind).toBe("cloud");

    const remote = makeThread(cloudThread.id);
    const live = buildUnifiedThreads(
      threadInput([pointer], [{ binding: environment, threads: [remote] }], {
        cloudThreads: [cloudThread],
      }),
    );
    expect(live).toHaveLength(1);
    expect(live[0]?.kind).toBe("live");
    expect(live[0]?.thread).toBe(remote);
  });

  test("a stand-in for another machine's thread stays hidden here, there, and in the cloud copy", () => {
    const standIn = makeThread("stand-in", {
      environment,
      remoteThreadId: ThreadId.make("caller"),
      spawned: true,
    });
    expect(buildUnifiedThreads(threadInput([standIn], []))).toEqual([]);

    const copied = makeThread("stand-in");
    const rows = buildUnifiedThreads(
      threadInput([copied], [{ binding: environment, threads: [standIn] }], {
        cloudThreads: [{ ...cloudThread, id: ThreadId.make("stand-in") }],
      }),
    );
    expect(rows).toEqual([]);
  });

  test("primary, worker, settled, deleted, and cloud-agent threads stay out of the list", () => {
    const primary = makeThread("primary");
    const delegated = makeThread("delegated");
    const settled = makeThread("settled", { settledAt: "2026-12-01T00:00:00.000Z" });
    const local = state({
      threads: [primary, delegated, settled, makeThread("open")],
      agentThreadIds: new Set([String(primary.id)]),
      threadDelegations: {
        parent: [
          makeDelegation("delegation", {
            parentThreadId: ThreadId.make("parent"),
            childThreadId: ThreadId.make("delegated"),
          }),
        ],
      },
    });
    const rows = buildUnifiedThreads({
      local: { controller: localController(), state: local },
      remotes: [],
      cloudAgents: [],
      cloudThreads: [
        cloudThread,
        { ...cloudThread, id: "deleted", deletedAt: "2026-12-01T00:00:00.000Z" },
        { ...cloudThread, id: "agent", agentId: "agent_1" },
        { ...cloudThread, id: "primary", agentId: "agent_1" },
      ],
      selfId: String(self.id),
      resolveCloudHost: makeCloudHostResolver([], String(self.id)),
    });

    expect(rows.map((row) => row.thread.id)).toEqual(["open", cloudThread.id]);
  });
});

describe("resolveThreadTarget", () => {
  test("resolves local, remote, connecting, offline, loading, and missing targets", () => {
    const localThread = makeThread("local");
    const remoteThread = makeThread("remote");
    const input = threadInput([localThread], [{ binding: environment, threads: [remoteThread] }], {
      cloudThreads: [
        { ...cloudThread, id: "cloud_offline" },
        {
          ...cloudThread,
          id: "cloud_online",
          environmentId: environment.id,
          environmentName: environment.name,
        },
      ],
      resolveCloudHost: makeCloudHostResolver(
        [
          linked(environment.id, environment.name, "online", "connecting"),
          linked("env_sleep", "Studio Mac", "offline"),
        ],
        String(self.id),
      ),
    });

    expect(resolveThreadTarget(input, "local", false)).toMatchObject({
      kind: "live",
      location: "local",
    });
    expect(resolveThreadTarget(input, "remote", false)).toMatchObject({
      kind: "live",
      location: "remote",
      environment,
    });
    expect(resolveThreadTarget(input, "cloud_online", false)).toMatchObject({
      kind: "connecting",
      hostName: environment.name,
    });
    expect(resolveThreadTarget(input, "cloud_offline", false)).toMatchObject({
      kind: "offline",
      hostName: "Studio Mac",
    });
    expect(resolveThreadTarget(input, "missing", true)).toEqual({ kind: "loading" });
    expect(resolveThreadTarget(input, "missing", false)).toEqual({ kind: "not-found" });
  });
});

describe("an on-demand SSH host", () => {
  const sleeper = { id: EnvironmentId.make("ssh_1"), name: "Sleeper" };

  test("stays detached while idle, and its moved threads offer to connect", () => {
    const idle = linked(sleeper.id, sleeper.name, "idle");
    expect(wantsRemoteWorkspace(idle, true)).toBe(false);
    expect(wantsRemoteWorkspace(idle, false)).toBe(false);

    const pointer = makeThread("pointer", {
      environment: sleeper,
      remoteThreadId: ThreadId.make("remote_t1"),
    });
    const resolve = (machine: FleetEnvironment) =>
      resolveThreadTarget(
        threadInput([pointer], [], { resolveCloudHost: makeCloudHostResolver([machine], null) }),
        "remote_t1",
        false,
      );
    expect(resolve(idle)).toEqual({ kind: "idle", environment: sleeper });
    expect(resolve(linked(sleeper.id, sleeper.name, "idle", "connecting")).kind).toBe("connecting");
    expect(resolve(linked(sleeper.id, sleeper.name, "offline")).kind).toBe("not-found");
  });
});

describe("hasTransportRoute", () => {
  test("keeps a connected workspace during a reconnect until the host is offline", () => {
    const connecting = linked("studio", "Studio", "offline", "connecting");
    expect(wantsRemoteWorkspace(connecting, true)).toBe(true);
    expect(wantsRemoteWorkspace(connecting, false)).toBe(false);
    expect(wantsRemoteWorkspace(linked("studio", "Studio", "offline"), true)).toBe(false);
  });

  test("requires a direct URL, relay tunnel, or active connection before opening a remote workspace", () => {
    const idleOnline = linked("env_idle", "Idle Box", "online");
    expect(hasTransportRoute(idleOnline)).toBe(false);
    expect(
      hasTransportRoute({
        ...idleOnline,
        environment: { ...idleOnline.environment, relayConnected: true },
      }),
    ).toBe(true);
    expect(
      hasTransportRoute({
        ...idleOnline,
        environment: { ...idleOnline.environment, reachability: "http://100.64.0.2:4173" },
      }),
    ).toBe(true);
    expect(hasTransportRoute(linked("env_conn", "Connecting Box", "online", "connecting"))).toBe(
      true,
    );
  });
});
