import { afterEach, expect, test } from "bun:test";
import {
  DriveRevisionId,
  FolderId,
  GoalId,
  SwarmId,
  ThreadAskId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import {
  createCaptainApi,
  createDriveApi,
  createWsSupervisor,
  ServerFetchError,
} from "../src/index.ts";

const id = ThreadId.make("t/1");
const root = "/api/threads/t%2F1";
const times = { createdAt: "now", updatedAt: "now" };
const servers: Array<{ stop: (force: boolean) => unknown }> = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
});

function fixture() {
  const requests: unknown[] = [];
  let response: unknown;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const body = await request.text();
      requests.push([
        request.method,
        url.pathname + url.search,
        ...(body ? [JSON.parse(body)] : []),
      ]);
      return response === undefined ? new Response(null, { status: 204 }) : Response.json(response);
    },
  });
  servers.push(server);
  const base = server.url.href;
  return {
    api: createCaptainApi(base),
    drive: createDriveApi(base),
    async check(call: () => Promise<unknown>, expected: unknown[], payload?: unknown) {
      response = payload;
      expect(await call()).toEqual(payload);
      expect(requests.splice(0)).toEqual([expected]);
    },
    reply(value: unknown) {
      response = value;
    },
  };
}

test("captains and crew use separate encoded thread IDs", async () => {
  const { api, check } = fixture();
  const captain = {
    name: "North",
    avatar: { kind: "image", url: "avatar.png" },
    description: null,
    alias: null,
    visibility: "private",
    drivePath: "north",
    limits: { maxBudgetUsd: null, maxTurns: null, maxConcurrentCrew: 2, allowedModels: [] },
    defaultModelStack: {},
    checkInIntervalMinutes: null,
    pinned: false,
    legacyAgentId: null,
    status: null,
  };
  await check(
    () => api.promoteCaptain(id, { name: "North" }),
    ["POST", root + "/promote-captain", { name: "North" }],
    captain,
  );
  await check(
    () => api.listCaptains(),
    ["GET", "/api/captains"],
    [
      {
        threadId: id,
        captain,
        captainSummary: {
          crewCount: 0,
          workingCrewCount: 0,
          crewNeedsYouCount: 0,
          ownNeedsYouCount: 0,
          openPrCount: 0,
          digestPreview: null,
        },
      },
    ],
  );
  await check(
    () => api.updateCaptain(id, { pinned: true }),
    ["PATCH", root + "/captain", { pinned: true }],
    { ...captain, pinned: true },
  );
  const crew = ThreadId.make("crew?#");
  await check(() => api.assignCrewThread(id, crew), ["POST", root + "/crew/crew%3F%23"]);
  await check(() => api.unassignCrewThread(id, crew), ["DELETE", root + "/crew/crew%3F%23"]);
  await check(() => api.listCrewThreads(id), ["GET", root + "/crew"], []);
  await check(() => api.listQuietRuns(id), ["GET", root + "/quiet-runs"], []);
  await check(() => api.setKeepAwake(id, false), ["PUT", root + "/keep-awake", { enabled: false }]);
  await check(() => api.demoteCaptain(id), ["DELETE", root + "/captain"]);
});

test("folder order and bulk actions preserve branded IDs", async () => {
  const { api, check } = fixture();
  const folder = {
    id: FolderId.make("f/1"),
    name: "Docs",
    color: null,
    sortOrder: 0,
    collapsed: false,
    ...times,
  };
  await check(
    () => api.createFolder({ name: "Docs" }),
    ["POST", "/api/folders", { name: "Docs" }],
    folder,
  );
  await check(() => api.listFolders(), ["GET", "/api/folders"], [folder]);
  await check(
    () => api.updateFolder(folder.id, { collapsed: true }),
    ["PATCH", "/api/folders/f%2F1", { collapsed: true }],
    { ...folder, collapsed: true },
  );
  await check(
    () => api.reorderFolders([folder.id]),
    ["POST", "/api/folders/reorder", { orderedIds: [folder.id] }],
    [folder],
  );
  await check(
    () => api.applyBulkThreadAction({ action: "folder", threadIds: [id], folderId: null }),
    ["POST", "/api/threads/bulk-action", { action: "folder", threadIds: [id], folderId: null }],
  );
  await check(
    () => api.archiveSettledWithoutOpenPrs(),
    ["POST", "/api/threads/archive-settled"],
    [id],
  );
  await check(() => api.deleteFolder(folder.id), ["DELETE", "/api/folders/f%2F1"]);
});

test("asks support crew filters, answers and per-captain counts", async () => {
  const { api, check } = fixture();
  const input = {
    kind: "decision",
    title: "Which file?",
    options: [],
    summaryBullets: [],
    allowFreeText: true,
  } as const;
  const ask = {
    ...input,
    id: ThreadAskId.make("a?"),
    threadId: id,
    sourceTurnId: null,
    crewThreadId: null,
    recommendedOptionId: null,
    recommendationReason: null,
    status: "pending",
    selectedOptionId: null,
    freeTextAnswer: null,
    metadataJson: null,
    createdAt: "now",
    resolvedAt: null,
  };
  await check(() => api.createThreadAsk(id, input), ["POST", root + "/asks", input], ask);
  await check(() => api.listThreadAsks(id), ["GET", root + "/asks"], [ask]);
  await check(
    () => api.listThreadAsks(id, { includeCrew: true, status: "pending" }),
    ["GET", root + "/asks?includeCrew=true&status=pending"],
    [ask],
  );
  await check(() => api.listGlobalPendingAsks(), ["GET", "/api/needs-you/asks"], [ask]);
  await check(() => api.getNeedsYouCounts(), ["GET", "/api/needs-you/counts"], {
    total: 1,
    asks: 1,
    approvals: 0,
    openPrs: 0,
    reviewFindings: 0,
    byCaptainThreadId: { [id]: 1 },
  });
  await check(
    () => api.resolveThreadAsk(ask.id, { action: "dismiss" }),
    ["POST", "/api/asks/a%3F/resolve", { action: "dismiss" }],
    { ...ask, status: "dismissed", resolvedAt: "now" },
  );
});

test("work splits, message versions and hunk verdicts", async () => {
  const { api, check } = fixture();
  const thread = {
    id: "child",
    projectId: "p",
    projectName: "project",
    title: "Docs",
    runtime: "local",
    branch: "main",
    cwd: "/repo",
    modelSelection: { providerId: "claude", providerKind: "claude", model: "test" },
    runtimeMode: "auto",
    interactionMode: "default",
    status: { kind: "idle" },
    ...times,
  };
  await check(
    () => api.createSideChat(id, { title: "Docs" }),
    ["POST", root + "/side-chat", { title: "Docs" }],
    thread,
  );
  await check(
    () => api.forkThread(id, { kind: "fork" }),
    ["POST", root + "/fork", { kind: "fork" }],
    thread,
  );
  const input = { mode: "read", title: "Docs", prompt: "Review docs" } as const;
  const run = {
    id: "run",
    rootThreadId: id,
    parentThreadId: id,
    childThreadId: "child",
    depth: 1,
    dottedPath: "1",
    mode: "read",
    title: "Docs",
    status: "running",
    summary: null,
    createdAt: "now",
    completedAt: null,
  };
  await check(() => api.spawnSubagent(id, input), ["POST", root + "/subagents", input], run);
  await check(() => api.listSubagents(id), ["GET", root + "/subagents"], [run]);
  const turnId = TurnId.make("turn/1");
  const version = { turnId, id: "v", threadId: id, version: 1, content: "Edit", createdAt: "now" };
  await check(
    () => api.createMessageVersion(turnId, "Edit"),
    ["POST", "/api/turns/turn%2F1/versions", { userMessage: "Edit" }],
    version,
  );
  await check(
    () => api.listMessageVersions(turnId),
    ["GET", "/api/turns/turn%2F1/versions"],
    [version],
  );
  const body = { filePath: "a/b &c", contentHash: "a+b=", verdict: "keep" } as const;
  const verdict = { ...body, id: "h", threadId: id, comment: null, updatedAt: "now" };
  await check(
    () => api.upsertHunkVerdict(id, body),
    ["PUT", root + "/hunk-verdicts", body],
    verdict,
  );
  await check(() => api.listHunkVerdicts(id), ["GET", root + "/hunk-verdicts"], [verdict]);
  await check(
    () => api.deleteHunkVerdict(id, body.filePath, body.contentHash),
    ["DELETE", root + "/hunk-verdicts?filePath=a%2Fb%20%26c&contentHash=a%2Bb%3D"],
  );
});

test("goals include history and swarms return a worker count", async () => {
  const { api, check } = fixture();
  const input = { key: "speed", title: "Speed", kind: "metric" } as const;
  const goal = {
    ...input,
    id: GoalId.make("g/1"),
    threadId: id,
    metricName: null,
    unit: null,
    direction: null,
    targetValue: null,
    currentValue: null,
    criteria: [],
    status: "active",
    ...times,
  };
  const path = "/api/goals/g%2F1";
  await check(() => api.createGoal(id, input), ["POST", root + "/goals", input], goal);
  await check(() => api.listGoals(id), ["GET", root + "/goals"], [goal]);
  await check(() => api.getGoal(goal.id), ["GET", path], { goal, points: [] });
  await check(
    () => api.updateGoal(goal.id, { status: "paused" }),
    ["PATCH", path, { status: "paused" }],
    { ...goal, status: "paused" },
  );
  await check(
    () => api.recordGoalPoint(goal.id, { value: 0 }),
    ["POST", path + "/points", { value: 0 }],
    { ...goal, currentValue: 0 },
  );
  await check(
    () => api.toggleGoalCriterion(goal.id, "x/y"),
    ["POST", path + "/criteria/x%2Fy/toggle"],
    goal,
  );
  const proposal = {
    pattern: "build",
    title: "Docs",
    brief: "Write docs",
    plannedWorkers: 2,
    maxBudgetUsd: null,
    maxTurnsPerWorker: null,
    models: [],
  } as const;
  const swarm = {
    ...proposal,
    id: SwarmId.make("s?"),
    captainThreadId: id,
    goalId: null,
    proposalAskId: null,
    status: "proposed",
    crewThreadIds: [],
    ...times,
  };
  await check(() => api.proposeSwarm(id, proposal), ["POST", root + "/swarms", proposal], swarm);
  await check(() => api.listSwarms(id), ["GET", root + "/swarms"], [swarm]);
  await check(
    () => api.resolveSwarmProposal(swarm.id, "approve", { maxBudgetUsd: null }),
    [
      "POST",
      "/api/swarms/s%3F/resolve",
      { decision: "approve", overrides: { maxBudgetUsd: null } },
    ],
    { swarm: { ...swarm, status: "running" }, workersToSpawn: 2 },
  );
  await check(
    () => api.resolveSwarmProposal(swarm.id, "half_workers"),
    ["POST", "/api/swarms/s%3F/resolve", { decision: "half_workers" }],
    { swarm: { ...swarm, status: "running", plannedWorkers: 1 }, workersToSpawn: 1 },
  );
});

test("Drive paths, commit messages, revisions and missing digests", async () => {
  const { drive, check } = fixture();
  const base = "/api/drive/captain/t%2F1";
  const path = "dir &/a#?.md";
  const file = {
    scope: "captain",
    scopeId: id,
    path,
    content: "text",
    updatedAt: "now",
    revisionId: DriveRevisionId.make("rev"),
  };
  const url = base + "/file?path=dir%20%26%2Fa%23%3F.md";
  await check(
    () => drive.listEntries("captain", id, "dir &"),
    ["GET", base + "/entries?subPath=dir%20%26"],
    [{ path, kind: "file", sizeBytes: 4, updatedAt: "now" }],
  );
  await check(
    () => drive.writeFile("captain", id, { path, content: "text", commitMessage: "Save" }),
    ["PUT", base + "/file", { path, content: "text", commitMessage: "Save" }],
    file,
  );
  await check(() => drive.readFile("captain", id, path), ["GET", url], file);
  await check(() => drive.deleteFile("captain", id, path), ["DELETE", url]);
  await check(
    () => drive.readFileAtRevision("captain", id, file.revisionId, path),
    ["GET", base + "/revision-file?revisionId=rev&path=dir%20%26%2Fa%23%3F.md"],
    file,
  );
  const rev = {
    author: "Scuttle Drive",
    id: file.revisionId,
    message: "Save",
    timestamp: "now",
    changedPaths: [path],
  };
  await check(() => drive.listRevisions("captain", id), ["GET", base + "/revisions"], [rev]);
  const restore = { revisionId: rev.id, path };
  await check(
    () => drive.restoreRevision("captain", id, restore),
    ["POST", base + "/restore", restore],
    rev,
  );
  await check(() => drive.readDigest(id), ["GET", root + "/digest"], null);
});

test("malformed response data fails at the transport boundary", async () => {
  const { api, drive, reply } = fixture();
  reply([{}]);
  for (const call of [
    api.listCaptains,
    api.listFolders,
    api.listGlobalPendingAsks,
    () => api.listSubagents(id),
    () => api.listGoals(id),
    () => api.listSwarms(id),
    () => drive.listRevisions("captain", id),
  ]) {
    await expect(call()).rejects.toBeInstanceOf(ServerFetchError);
  }
});

test("the WebSocket supervisor delivers workspace changes and drops invalid events", async () => {
  const events = [
    { kind: "folders.changed" },
    { kind: "drive.changed", scope: "captain", scopeId: id, path: "NOTES.md" },
    ...[
      "thread.asks.changed",
      "thread.captain.changed",
      "goals.changed",
      "swarms.changed",
      "subagents.changed",
    ].map((kind) => ({ kind, threadId: id })),
  ];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      if (!server.upgrade(request)) return new Response(null, { status: 400 });
    },
    websocket: {
      open(ws) {
        ws.send(JSON.stringify({ kind: "drive.changed" }));
        for (const event of events) ws.send(JSON.stringify(event));
      },
      message() {},
    },
  });
  servers.push(server);
  const received: unknown[] = [];
  const done = Promise.withResolvers<void>();
  const supervisor = createWsSupervisor({
    baseUrl: server.url.href,
    onEvent(event) {
      received.push(event);
      if (event.kind === "subagents.changed") done.resolve();
    },
  });
  try {
    await done.promise;
    expect(received).toEqual(events);
  } finally {
    supervisor.close();
  }
});
