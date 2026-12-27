import { describe, expect, it } from "bun:test";
import { ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  AgentDelegation,
  CloudProjectId,
  DelegationLink,
  EnvironmentCapabilities,
  EnvironmentConnection,
  EnvironmentId,
  FleetEnvironmentList,
  HandoffExportResult,
  HandoffImportInput,
  HandoffImportedResult,
  InboundDelegationInput,
  InboundDelegationResult,
  OrchestrateInput,
  OrchestrateResult,
  ProjectTarget,
  RemoteToolName,
  RemoteWorkerRef,
  RemoteWorkerSnapshot,
  ResolveProjectResult,
  RpcRequest,
  SubscribeFilter,
  Thread,
} from "../src/index.ts";

const decodeAs =
  <A>(schema: Schema.Decoder<A>) =>
  (value: unknown): A =>
    Schema.decodeUnknownSync(schema)(value);

const decodeWorkerRef = decodeAs(RemoteWorkerRef);
const encodeWorkerRef = Schema.encodeSync(RemoteWorkerRef);
const decodeProjectTarget = decodeAs(ProjectTarget);
const decodeResolveResult = decodeAs(ResolveProjectResult);
const decodeThread = decodeAs(Thread);
const encodeThread = Schema.encodeSync(Thread);
const decodeDelegation = decodeAs(AgentDelegation);
const encodeDelegation = Schema.encodeSync(AgentDelegation);
const decodeDelegationLink = decodeAs(DelegationLink);
const encodeDelegationLink = Schema.encodeSync(DelegationLink);
const decodeRpc = decodeAs(RpcRequest);
const decodeInboundInput = decodeAs(InboundDelegationInput);
const decodeInboundResult = decodeAs(InboundDelegationResult);
const decodeWorkerSnapshot = decodeAs(RemoteWorkerSnapshot);
const decodeOrchestrateInput = decodeAs(OrchestrateInput);
const decodeOrchestrateResult = decodeAs(OrchestrateResult);
const decodeCapabilities = decodeAs(EnvironmentCapabilities);
const decodeHandoffImport = decodeAs(HandoffImportInput);
const decodeHandoffImported = decodeAs(HandoffImportedResult);
const decodeHandoffExport = decodeAs(HandoffExportResult);
const decodeFleet = decodeAs(FleetEnvironmentList);
const decodeConnection = decodeAs(EnvironmentConnection);
const decodeSubscribeFilter = decodeAs(SubscribeFilter);
const decodeRemoteToolName = decodeAs(RemoteToolName);

const TIMESTAMP = "2026-12-01T00:00:00.000Z";

const env = { id: EnvironmentId.make("env_1"), name: "Laptop" };
const projectId = ProjectId.make("project-1");
const cloudProjectId = CloudProjectId.make("github:a/b");

const modelSelection = {
  providerId: "claude",
  providerKind: "claude",
  model: "claude-sonnet-5-5",
};

const thread = {
  id: "thread-1",
  projectId: "project-1",
  projectName: "Scuttle",
  title: "Worker",
  runtime: "local",
  branch: "main",
  cwd: "/repo",
  modelSelection,
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const cloudThread = {
  id: "thread-1",
  title: "Lead",
  branch: "main",
  runtime: "local",
  runtimeMode: "auto",
  interactionMode: "default",
  modelSelection,
  status: { kind: "idle" },
  settledAt: null,
  activeSummary: null,
  agentId: null,
  pinnedAt: null,
  archivedAt: null,
  unreadAt: null,
  handoffs: [],
  cloudProjectId: "github:a/b",
  projectName: "Scuttle",
  cwd: "/repo",
  environmentId: "env_1",
  environmentName: "Laptop",
  bindingVersion: 1,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  deletedAt: null,
};

const delegation = {
  id: "delegation-1",
  parentThreadId: "thread-parent",
  childThreadId: "thread-1",
  role: "workhorse",
  kind: "task",
  title: "Worker",
  brief: "Do the work",
  modelSelection,
  status: "running",
  bounceCount: 0,
  maxBounces: 3,
  createdAt: TIMESTAMP,
};

const projectCandidate = {
  id: "project-1",
  name: "Scuttle",
  path: "/repo",
  defaultBranch: "main",
  cloudProjectId: null,
  isScratch: false,
};

const linkedEnvironment = {
  id: "env_1",
  name: "Laptop",
  hostname: "laptop",
  os: "linux",
  arch: "x64",
  scuttleVersion: "0.7.2",
  status: "online",
  localServer: "up",
  lastSeenAt: TIMESTAMP,
  createdAt: TIMESTAMP,
};

describe("remote orchestration contracts", () => {
  it("round-trips remote worker refs through live and stale sync states", () => {
    const live = decodeWorkerRef({
      environment: env,
      threadId: "thread-1",
      delegationId: "delegation-1",
      sync: { kind: "live", at: TIMESTAMP },
    });
    expect(live.environment).toEqual(env);
    expect(live.sync).toEqual({ kind: "live", at: TIMESTAMP });
    expect(encodeWorkerRef(live)).toEqual({
      environment: env,
      threadId: "thread-1",
      delegationId: "delegation-1",
      sync: { kind: "live", at: TIMESTAMP },
    });

    const stale = decodeWorkerRef({
      environment: env,
      threadId: "thread-1",
      delegationId: "delegation-1",
      sync: {
        kind: "stale",
        at: null,
        reason: "offline",
        message: "Laptop is offline.",
      },
    });
    expect(stale.sync.kind).toBe("stale");
  });

  it("decodes every project target shape and both resolve outcomes", () => {
    expect(decodeProjectTarget({ kind: "id", projectId: "project-1" })).toEqual({
      kind: "id",
      projectId,
    });
    expect(decodeProjectTarget({ kind: "cwd", cwd: "/repo", create: true })).toEqual({
      kind: "cwd",
      cwd: "/repo",
      create: true,
    });
    expect(decodeProjectTarget({ kind: "scratch" })).toEqual({ kind: "scratch" });
    expect(decodeProjectTarget({ kind: "git-remote", cloudProjectId: "github:a/b" })).toEqual({
      kind: "git-remote",
      cloudProjectId,
    });

    const resolved = decodeResolveResult({
      kind: "resolved",
      matchedBy: "id",
      project: projectCandidate,
      alternatives: [],
    });
    expect(resolved.kind).toBe("resolved");

    const unresolved = decodeResolveResult({
      kind: "unresolved",
      reason: "not-found",
      message: "No project matches.",
      projects: [projectCandidate],
      omittedCount: 0,
    });
    expect(unresolved.kind).toBe("unresolved");
  });

  it("decodes inbound delegation inputs, snapshots, and results", () => {
    const caller = {
      environment: null,
      threadId: "thread-parent",
      title: "Parent",
      providerKind: "claude",
      runtimeMode: "auto",
      depth: 0,
    };
    const input = decodeInboundInput({
      requestId: "req-1",
      caller,
      project: { kind: "id", projectId: "project-1" },
      task: {
        title: "Worker",
        brief: "Do the work",
        role: "workhorse",
        kind: "task",
        runtime: "local",
        runtimeMode: "auto",
        providerId: "claude",
        model: "claude-sonnet-5-5",
        effort: "high",
        helperModels: "off",
        branch: "main",
        headBranch: "work/worker",
        shareWorktreeWith: "parent",
      },
    });
    expect(input.requestId).toBe("req-1");
    expect(input.task.role).toBe("workhorse");

    const snapshot = decodeWorkerSnapshot({
      delegation,
      thread,
      questions: [],
      approvals: [],
    });
    expect(String(snapshot.delegation.id)).toBe("delegation-1");

    const result = decodeInboundResult({
      project: projectCandidate,
      matchedBy: "id",
      workers: [snapshot],
      failures: [{ seat: "small", message: "Could not start." }],
      warnings: [{ code: "branch_mismatch", message: "Branch differs." }],
    });
    expect(result.failures).toHaveLength(1);
  });

  it("decodes orchestration inputs, results, tool names, and capabilities", () => {
    expect(decodeRemoteToolName("scuttle_task_answer")).toBe("scuttle_task_answer");
    expect(
      decodeOrchestrateInput({
        caller: {
          environment: env,
          threadId: "thread-parent",
          title: "Parent",
          providerKind: "codex",
          runtimeMode: "auto",
          depth: 1,
        },
        project: { kind: "scratch" },
        tool: "scuttle_thread_list",
        args: { scope: "all", limit: 10 },
      }).tool,
    ).toBe("scuttle_thread_list");
    expect(decodeOrchestrateResult({ kind: "ok", result: { count: 1 } }).kind).toBe("ok");
    expect(decodeOrchestrateResult({ kind: "error", message: "Nope." }).kind).toBe("error");

    const capabilities = decodeCapabilities({
      protocolVersion: 1,
      serverVersion: "0.7.2",
      environment: env,
      features: ["capabilities", "project-resolve"],
      roles: ["medium"],
      roleModels: { configured: {} },
      providers: [],
      unavailableProviders: [],
    });
    expect(capabilities.protocolVersion).toBe(1);
  });

  it("decodes handoff transfer and fleet proxy contracts", () => {
    const record = { thread: cloudThread, turns: [], agent: null };
    const imported = decodeHandoffImport({
      handoffId: "handoff-1",
      source: env,
      project: { kind: "cwd", cwd: "/repo", create: false },
      record,
      summary: "Moved from laptop.",
      fromCwd: "/repo",
      crew: { environment: env, workers: [] },
    });
    expect(imported.record.thread.id).toBe("thread-1");
    expect(
      decodeHandoffImported({
        threadId: "thread-1",
        cwd: "/repo",
        project: projectCandidate,
        matchedBy: "cwd",
        warnings: [],
      }).matchedBy,
    ).toBe("cwd");
    expect(
      decodeHandoffExport({
        record,
        sessionEpoch: 1,
        lastTurnId: null,
        summary: "Ready to move.",
        workers: [],
        cloudProjectId: "github:a/b",
      }).cloudProjectId,
    ).toBe(cloudProjectId);

    for (const connection of [
      { kind: "connected", route: "direct", rttMs: 12 },
      { kind: "idle" },
      { kind: "connecting" },
      { kind: "unavailable", reason: "timeout", message: "Timed out." },
    ] as const) {
      expect(decodeConnection(connection).kind).toBe(connection.kind);
    }
    expect(
      decodeFleet({
        selfEnvironmentId: "env_1",
        environments: [
          {
            environment: linkedEnvironment,
            isSelf: true,
            connection: { kind: "connected", route: "relay", rttMs: 30 },
          },
        ],
      }).environments,
    ).toHaveLength(1);
  });
});

describe("legacy contract compatibility", () => {
  it("decodes threads, delegations, and links without the new optional fields", () => {
    const decodedThread = decodeThread(thread);
    expect(decodedThread.remoteThreadId).toBeUndefined();
    expect(encodeThread(decodedThread)).not.toHaveProperty("remoteThreadId");

    const decodedDelegation = decodeDelegation(delegation);
    expect(decodedDelegation.remote).toBeUndefined();
    expect(encodeDelegation(decodedDelegation)).not.toHaveProperty("remote");

    const decodedLink = decodeDelegationLink({
      delegationId: "delegation-1",
      parentThreadId: "thread-parent",
      childThreadId: "thread-1",
      status: "running",
      title: "Worker",
      role: "workhorse",
      providerId: "claude",
      model: "claude-sonnet-5-5",
    });
    expect(decodedLink.remote).toBeUndefined();
    expect(encodeDelegationLink(decodedLink)).not.toHaveProperty("remote");
  });

  it("decodes new optional fields alongside legacy payloads", () => {
    expect(
      String(decodeThread({ ...thread, remoteThreadId: "remote-thread-1" }).remoteThreadId),
    ).toBe("remote-thread-1");
    expect(
      decodeDelegation({
        ...delegation,
        remote: {
          environment: env,
          threadId: "remote-thread-1",
          delegationId: "remote-delegation-1",
          sync: { kind: "live", at: TIMESTAMP },
        },
      }).remote?.environment.id,
    ).toBe(env.id);
  });

  it("decodes legacy RPC requests and the new subscribe requests", () => {
    expect(decodeRpc({ kind: "ping", id: "1" }).kind).toBe("ping");
    expect(decodeRpc({ kind: "health", id: "1" }).kind).toBe("health");
    expect(decodeRpc({ kind: "subscribe", id: "s1", filter: { kind: "all" } })).toEqual({
      kind: "subscribe",
      id: "s1",
      filter: { kind: "all" },
    });
    expect(
      decodeRpc({
        kind: "subscribe",
        id: "s2",
        filter: { kind: "workers", threadIds: ["thread-1"] },
      }),
    ).toMatchObject({ filter: { kind: "workers", threadIds: ["thread-1"] } });
    expect(decodeSubscribeFilter({ kind: "workers", threadIds: [] })).toEqual({
      kind: "workers",
      threadIds: [],
    });
  });
});
