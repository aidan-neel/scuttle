import { describe, expect, test } from "bun:test";
import { EnvironmentId, type FleetEnvironment, type LinkedEnvironment } from "@scuttle/contracts";
import { AgentMemoryId, TurnId } from "@scuttle/shared/ids";
import { fleetAgentDirectory } from "../../src/lib/fleetSelectors.ts";
import {
  agentChoices,
  buildEnvironmentHostCounts,
  buildUnifiedAgents,
  makeCloudHostResolver,
  resolveAgentTarget,
  type UnifiedAgentInput,
  type UnifiedThreadInput,
} from "../../src/lib/useFleetThreads.ts";
import { createInitialWorkspaceState } from "../../src/lib/workspaceReducer.ts";
import { createWorkspaceController } from "../../src/lib/workspaceController.ts";
import { cloudAgent, cloudThread } from "../support/cloudFleetFixtures.ts";
import {
  makeAgent,
  makeDetail,
  makeThread,
  makeTurn,
  TEST_TIME,
} from "../support/workspaceFixtures.ts";

const environment = { id: EnvironmentId.make("env_online"), name: "Laptop" };
const offline = { id: EnvironmentId.make("env_sleep"), name: "Studio Mac" };
const self = { id: EnvironmentId.make("env_self"), name: "This machine" };

const linked = (
  binding: { id: ReturnType<typeof EnvironmentId.make>; name: string },
  status: "online" | "offline",
  connectionKind: "idle" | "connecting" = "idle",
): FleetEnvironment => {
  const env: LinkedEnvironment = {
    id: binding.id,
    name: binding.name,
    hostname: `${binding.id}.local`,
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

const localController = () => createWorkspaceController({ kind: "local" });
const remoteController = (binding: { id: ReturnType<typeof EnvironmentId.make>; name: string }) =>
  createWorkspaceController({
    kind: "remote",
    environmentId: binding.id,
    environmentName: binding.name,
  });

const localAgent = makeAgent("local", "local-primary");
const remoteAgent = makeAgent("remote", "remote-primary");

const machines = [linked(environment, "online"), linked(offline, "offline")];
const resolveCloudHost = makeCloudHostResolver(machines, String(self.id));

describe("buildUnifiedAgents", () => {
  test("keeps both histories and memories addressable after selecting one default by id", () => {
    const here = makeAgent("z", "primary-z", { isDefault: true });
    const there = makeAgent("a", "primary-a", { isDefault: true });
    const local = localController();
    const remote = remoteController(environment);
    for (const [controller, agent] of [
      [local, here],
      [remote, there],
    ] as const) {
      controller.store.dispatch({
        kind: "agentDetailLoaded",
        detail: {
          agent,
          primaryThread: makeDetail(agent.primaryThreadId, [
            makeTurn(agent.primaryThreadId, agent.id),
          ]),
          memories: [
            {
              id: AgentMemoryId.make(agent.id),
              agentId: agent.id,
              title: "Preference",
              content: agent.id,
              category: "fact",
              source: "user",
              pinned: false,
              createdAt: TEST_TIME,
              updatedAt: TEST_TIME,
            },
          ],
          issues: [],
          delegations: [],
          checkIns: [],
        },
      });
    }
    const input = {
      local: { controller: local, agents: local.store.getState().agents },
      remotes: [{ environment, controller: remote, agents: remote.store.getState().agents }],
      cloud: [{ ...cloudAgent, id: there.id }],
      resolveCloudHost,
    };
    const { rows, defaults, master } = fleetAgentDirectory(input);
    expect(rows.map((row) => row.agent.id)).toEqual([there.id]);
    expect(agentChoices([here], master?.agent)).toEqual([there]);
    expect(agentChoices([here, there])).toEqual([there]);
    expect(agentChoices([there, here], here)).toEqual([here]);
    expect(defaults.map((row) => row.agent.id)).toEqual([there.id, here.id]);
    for (const { agent } of defaults) {
      const resolved = resolveAgentTarget(input, agent.id, false);
      if (resolved.kind !== "live" || !resolved.controller) throw new Error("Missing history");
      const state = resolved.controller.store.getState();
      expect(state.threadDetails[agent.primaryThreadId]?.turns[0]?.id).toBe(TurnId.make(agent.id));
      expect(state.agentWork[agent.id]?.memories[0]?.content).toBe(agent.id);
    }
  });

  test("an offline default yields to a live host until the next session", () => {
    const here = { ...localAgent, isDefault: true };
    const there = { ...remoteAgent, isDefault: true, createdAt: "2024-01-01T00:00:00.000Z" };
    const input = {
      local: { controller: localController(), agents: [here] },
      remotes: [],
      cloud: [{ ...cloudAgent, id: there.id, isDefault: true, createdAt: there.createdAt }],
      resolveCloudHost,
    };
    const fallback = fleetAgentDirectory(input, there.id);
    expect(fallback.rows).toHaveLength(1);
    expect(fallback.master?.location).toBe("local");
    const connected = {
      ...input,
      remotes: [{ environment, controller: remoteController(environment), agents: [there] }],
    };
    expect(fleetAgentDirectory(connected, fallback.master?.agent.id).master?.agent).toBe(here);
    expect(fleetAgentDirectory(connected).master?.hostName).toBe(environment.name);
  });

  test("recognizes the original offline scratch profile without matching by name", () => {
    const legacy = {
      ...cloudAgent,
      projectName: "No project",
      instructionsMd:
        "# Ada\n\nYou are **Ada**, the default master Scuttle orchestrator across all registered projects, persistent agents, and linked machines.",
    };
    const rows = buildUnifiedAgents({
      local: { controller: localController(), agents: [{ ...localAgent, isDefault: true }] },
      remotes: [],
      cloud: [legacy, { ...legacy, id: "custom", isDefault: false }],
      resolveCloudHost,
    });
    expect(rows.map((row) => row.agent.id)).toEqual([localAgent.id, "custom"]);
  });

  test("linked machines agree on the oldest live default, even if renamed", () => {
    const older = {
      ...remoteAgent,
      name: "Atlas",
      isDefault: true,
      createdAt: "2025-01-01T00:00:00.000Z",
    };
    const newer = { ...localAgent, name: "Scuttle", isDefault: true };
    const userAgent = makeAgent("custom", "custom-thread", { name: "Scuttle" });
    for (const [here, there] of [
      [newer, older],
      [older, newer],
    ] as const) {
      const rows = buildUnifiedAgents({
        local: { controller: localController(), agents: [here, userAgent] },
        remotes: [{ environment, controller: remoteController(environment), agents: [there] }],
        cloud: [],
        resolveCloudHost,
      });
      expect(rows.map((row) => row.agent.id).sort()).toEqual([userAgent.id, older.id]);
    }
  });

  test("combines local, remote, and offline cloud agents while live rows win by id", () => {
    const cloud = [
      cloudAgent,
      { ...cloudAgent, id: localAgent.id },
      { ...cloudAgent, id: remoteAgent.id },
      { ...cloudAgent, id: "gone", deletedAt: TEST_TIME },
    ];
    const input: UnifiedAgentInput = {
      local: { controller: localController(), agents: [localAgent] },
      remotes: [
        {
          environment,
          controller: remoteController(environment),
          agents: [remoteAgent],
        },
      ],
      cloud,
      resolveCloudHost,
    };

    const rows = buildUnifiedAgents(input);
    expect(rows.map((row) => row.agent.id)).toEqual([localAgent.id, remoteAgent.id, cloudAgent.id]);
    expect(rows.find((row) => row.agent.id === localAgent.id)).toMatchObject({
      kind: "live",
      location: "local",
      hostName: null,
    });
    expect(rows.find((row) => row.agent.id === remoteAgent.id)).toMatchObject({
      kind: "live",
      location: "remote",
      environment,
      hostName: "Laptop",
    });
    expect(rows.find((row) => row.agent.id === cloudAgent.id)).toMatchObject({
      kind: "cloud",
      hostState: "offline",
      hostName: "Studio Mac",
    });
  });

  test("a remote live agent beats a stale local pointer bound to that environment", () => {
    const pointer = makeAgent("moved", "primary", { environment });
    const live = makeAgent("moved", "primary");
    const rows = buildUnifiedAgents({
      local: { controller: localController(), agents: [pointer] },
      remotes: [
        {
          environment,
          controller: remoteController(environment),
          agents: [live],
        },
      ],
      cloud: [{ ...cloudAgent, id: "moved", environmentId: environment.id }],
      resolveCloudHost,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "live", location: "remote", agent: live });
  });
});

describe("resolveAgentTarget", () => {
  test("resolves live, connecting, offline, loading, and missing agents", () => {
    const input: UnifiedAgentInput = {
      local: { controller: localController(), agents: [localAgent] },
      remotes: [
        {
          environment,
          controller: remoteController(environment),
          agents: [remoteAgent],
        },
      ],
      cloud: [
        cloudAgent,
        {
          ...cloudAgent,
          id: "online_cloud",
          environmentId: environment.id,
          environmentName: environment.name,
        },
      ],
      resolveCloudHost,
    };

    expect(resolveAgentTarget(input, localAgent.id, false)).toMatchObject({
      kind: "live",
      location: "local",
    });
    expect(resolveAgentTarget(input, remoteAgent.id, false)).toMatchObject({
      kind: "live",
      location: "remote",
    });
    expect(resolveAgentTarget(input, "online_cloud", false)).toMatchObject({
      kind: "connecting",
      hostName: "Laptop",
    });
    expect(resolveAgentTarget(input, cloudAgent.id, false)).toMatchObject({
      kind: "offline",
      hostName: "Studio Mac",
    });
    expect(resolveAgentTarget(input, "missing", true)).toEqual({ kind: "loading" });
    expect(resolveAgentTarget(input, "missing", false)).toEqual({ kind: "not-found" });
  });
});

describe("buildEnvironmentHostCounts", () => {
  test("counts active agents and threads per host without double counting live copies", () => {
    const local = {
      controller: localController(),
      state: {
        ...createInitialWorkspaceState(),
        loading: false,
        agents: [localAgent],
        threads: [makeThread("local-open"), makeThread("local-settled", { settledAt: TEST_TIME })],
      },
    };
    const remoteState = {
      ...createInitialWorkspaceState(),
      loading: false,
      agents: [remoteAgent],
      threads: [makeThread("remote-open"), makeThread("same-id")],
    };
    const input: UnifiedThreadInput & { readonly hosts?: readonly string[] } = {
      local,
      remotes: [
        {
          environment,
          controller: remoteController(environment),
          state: remoteState,
        },
      ],
      cloudAgents: [{ ...cloudAgent, environmentId: offline.id, environmentName: offline.name }],
      cloudThreads: [
        { ...cloudThread, id: "cloud-open" },
        {
          ...cloudThread,
          id: "same-id",
          environmentId: environment.id,
          environmentName: environment.name,
        },
        { ...cloudThread, id: "cloud-settled", settledAt: TEST_TIME },
      ],
      selfId: String(self.id),
      resolveCloudHost,
      hosts: ["local", environment.id, offline.id],
    };

    const counts = buildEnvironmentHostCounts(input);
    expect(counts.get("local")).toEqual({ agents: 1, threads: 1 });
    expect(counts.get(String(environment.id))).toEqual({ agents: 1, threads: 2 });
    expect(counts.get(String(offline.id))).toEqual({ agents: 1, threads: 1 });
  });
});
