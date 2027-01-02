import { expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import * as C from "../src/index.ts";

const dates = { createdAt: "t", updatedAt: "t" };
const model = { providerKind: "claude", providerId: "a", model: "m" };
const avatar = { kind: "preset", shape: "orb", color: "blue" };
const limits = { maxBudgetUsd: 25, maxTurns: 60, maxConcurrentCrew: 4, allowedModels: [model] };
const facet = {
  name: "Lead",
  avatar,
  description: null,
  alias: null,
  visibility: "private",
  drivePath: "captains/t",
  limits,
  defaultModelStack: { high: model },
  checkInIntervalMinutes: null,
  pinned: true,
  legacyAgentId: null,
  status: null,
};
const summary = {
  crewCount: 1,
  workingCrewCount: 1,
  crewNeedsYouCount: 0,
  ownNeedsYouCount: 0,
  openPrCount: 0,
  digestPreview: null,
};

test("captain identity, promotion, updates, digest and quiet runs", () => {
  for (const item of [
    avatar,
    { kind: "emoji", emoji: "🐙", color: "blue" },
    { kind: "image", url: "/avatar.png" },
  ]) {
    expect(Schema.is(C.CaptainAvatar)(item)).toBe(true);
  }
  expect(Schema.is(C.CaptainAvatar)({ kind: "preset", emoji: "x" })).toBe(false);
  expect(Schema.is(C.CaptainLimits)({ ...limits, maxConcurrentCrew: -1 })).toBe(false);
  expect(Schema.is(C.PromoteCaptainRequest)({ name: "Lead" })).toBe(true);
  expect(Schema.is(C.UpdateCaptainRequest)({ alias: null })).toBe(true);
  expect(Schema.is(C.CaptainDigest)({ path: "DIGEST.md", content: "Ready", updatedAt: "t" })).toBe(
    true,
  );
  expect(
    Schema.is(C.CaptainQuietRun)({
      id: "r",
      threadId: "t",
      source: "schedule",
      summary: "OK",
      eventCount: 1,
      createdAt: "t",
    }),
  ).toBe(true);
  expect<unknown>(Schema.decodeUnknownSync(C.CaptainFacet)(facet)).toEqual(facet);
  const { status: _status, ...withoutStatus } = facet;
  expect<unknown>(Schema.decodeUnknownSync(C.CaptainFacet)(withoutStatus)).toEqual(facet);
  expect(Schema.is(C.CaptainFacet)({ ...facet, status: "Fixing the tabs" })).toBe(true);
  expect(Schema.is(C.CaptainFacet)({ ...facet, status: "x".repeat(81) })).toBe(false);
  expect(Schema.is(C.CaptainCrewSummary)(summary)).toBe(true);
});
test("legacy and extended thread payloads round trip", () => {
  const thread = {
    ...dates,
    id: "t",
    projectId: "p",
    projectName: "P",
    title: "Work",
    runtime: "local",
    branch: "main",
    cwd: "/p",
    modelSelection: model,
    runtimeMode: "full-access",
    interactionMode: "default",
    status: { kind: "idle" },
  };
  const extended = {
    ...thread,
    captain: facet,
    captainSummary: summary,
    captainThreadId: "lead",
    folderId: "f",
    pinned: true,
    tags: ["a"],
    splitKind: "crew",
    parentThreadId: "lead",
    keepAwake: true,
  };
  for (const value of [thread, extended])
    expect<unknown>(Schema.decodeUnknownSync(C.Thread)(value)).toEqual(value);
});
test("folder patches and action-specific bulk payloads", () => {
  expect(
    Schema.is(C.Folder)({
      ...dates,
      id: "f",
      name: "Work",
      color: null,
      sortOrder: 0,
      collapsed: false,
    }),
  ).toBe(true);
  expect(Schema.is(C.CreateFolderRequest)({ name: "Work" })).toBe(true);
  expect(Schema.is(C.UpdateFolderRequest)({ collapsed: true })).toBe(true);
  for (const action of [
    { action: "tag", tag: "ready" },
    { action: "folder", folderId: null },
    { action: "captain", captainThreadId: "t" },
    { action: "pin", pinned: true },
    { action: "settle" },
    { action: "archive" },
    { action: "delete" },
  ]) {
    expect(Schema.is(C.BulkThreadActionRequest)({ ...action, threadIds: ["t"] })).toBe(true);
  }
  expect(Schema.is(C.BulkThreadActionRequest)({ threadIds: ["t"], action: "pin" })).toBe(false);
});
test("structured questions accept choices, free text and dismissal", () => {
  const option = { id: "1", label: "Ship", recommended: true };
  const request = {
    kind: "decision",
    title: "Ship?",
    summaryBullets: ["Tests passed"],
    options: [option],
    allowFreeText: true,
  };
  expect(Schema.is(C.ThreadAskOption)(option)).toBe(true);
  expect(Schema.is(C.CreateThreadAskRequest)(request)).toBe(true);
  expect(Schema.is(C.CreateThreadAskRequest)({ ...request, kind: "unknown" })).toBe(false);
  expect(
    Schema.is(C.ThreadAsk)({
      ...request,
      id: "a",
      threadId: "t",
      sourceTurnId: null,
      crewThreadId: null,
      recommendedOptionId: "1",
      recommendationReason: null,
      status: "pending",
      selectedOptionId: null,
      freeTextAnswer: null,
      metadataJson: null,
      createdAt: "t",
      resolvedAt: null,
    }),
  ).toBe(true);
  for (const answer of [
    { action: "answer", selectedOptionId: "1" },
    { action: "answer", freeTextAnswer: "Wait" },
    { action: "dismiss" },
  ])
    expect(Schema.is(C.AnswerThreadAskRequest)(answer)).toBe(true);
});
test("drive files and revisions", () => {
  const file = { path: "NOTES.md", content: "notes" };
  expect(
    Schema.is(C.DriveEntry)({ path: file.path, kind: "file", sizeBytes: 5, updatedAt: "t" }),
  ).toBe(true);
  expect(
    Schema.is(C.DriveFileContent)({
      ...file,
      scope: "captain",
      scopeId: "t",
      updatedAt: "t",
      revisionId: null,
    }),
  ).toBe(true);
  expect(Schema.is(C.WriteDriveFileRequest)(file)).toBe(true);
  expect(
    Schema.is(C.DriveRevision)({
      id: "r",
      message: "Save",
      timestamp: "t",
      changedPaths: [file.path],
    }),
  ).toBe(true);
  expect(Schema.is(C.RestoreDriveRevisionRequest)({ revisionId: "r" })).toBe(true);
  expect(Schema.is(C.RestoreDriveRevisionRequest)({ revisionId: "" })).toBe(false);
});
test("goal metrics, criteria and proposed swarms", () => {
  const goal = {
    key: "speed",
    title: "Latency",
    kind: "metric",
    metricName: "p95",
    unit: "ms",
    direction: "lower",
    targetValue: 10,
    criteria: [],
  };
  expect(Schema.is(C.CreateGoalRequest)(goal)).toBe(true);
  expect(
    Schema.is(C.UpdateGoalRequest)({
      status: "paused",
      criteria: [{ id: "a", label: "Test", done: false }],
    }),
  ).toBe(true);
  expect(
    Schema.is(C.CaptainGoal)({
      ...dates,
      ...goal,
      id: "g",
      threadId: "t",
      currentValue: null,
      status: "active",
    }),
  ).toBe(true);
  expect(Schema.is(C.RecordGoalPointRequest)({ value: 12 })).toBe(true);
  expect(
    Schema.is(C.GoalMetricPoint)({
      id: "p",
      goalId: "g",
      value: 12,
      label: null,
      commitSha: null,
      threadId: null,
      recordedAt: "t",
    }),
  ).toBe(true);
  const swarm = {
    pattern: "hillclimb",
    title: "Tune",
    brief: "Lower latency",
    plannedWorkers: 2,
    maxBudgetUsd: 10,
    maxTurnsPerWorker: null,
    models: [model],
    goalId: "g",
  };
  expect(Schema.is(C.ProposeSwarmRequest)(swarm)).toBe(true);
  expect(Schema.is(C.ProposeSwarmRequest)({ ...swarm, plannedWorkers: 0 })).toBe(false);
  expect(
    Schema.is(C.CaptainSwarm)({
      ...swarm,
      ...dates,
      id: "s",
      captainThreadId: "t",
      proposalAskId: "a",
      status: "proposed",
      crewThreadIds: [],
    }),
  ).toBe(true);
});
test("work splits, message versions and hunk verdicts", () => {
  expect(Schema.is(C.CreateSideChatRequest)({ selectedText: "text" })).toBe(true);
  expect(Schema.is(C.ForkThreadRequest)({ kind: "fork_summary" })).toBe(true);
  expect(Schema.is(C.AssignCrewRequest)({ captainThreadId: null })).toBe(true);
  const spawn = { mode: "read", title: "Audit", prompt: "Read" };
  expect(Schema.is(C.SpawnSubagentRequest)(spawn)).toBe(true);
  expect(Schema.is(C.SpawnSubagentRequest)({ ...spawn, maxDepth: 9 })).toBe(false);
  expect(
    Schema.is(C.SubagentRun)({
      id: "s",
      rootThreadId: "t",
      parentThreadId: "p",
      childThreadId: "c",
      depth: 2,
      dottedPath: "1.2",
      mode: "read",
      title: "Audit",
      status: "running",
      summary: null,
      createdAt: "t",
      completedAt: null,
    }),
  ).toBe(true);
  expect(
    Schema.is(C.TurnMessageVersion)({
      id: "m",
      threadId: "t",
      turnId: "u",
      version: 1,
      content: "Hi",
      createdAt: "t",
    }),
  ).toBe(true);
  const verdict = { filePath: "a", contentHash: "hash", verdict: "keep" };
  expect(Schema.is(C.UpsertHunkVerdictRequest)(verdict)).toBe(true);
  expect(
    Schema.is(C.HunkVerdict)({ ...verdict, id: "v", threadId: "t", comment: null, updatedAt: "t" }),
  ).toBe(true);
});
test("workspace invalidations and optional browser evidence", () => {
  for (const kind of [
    "thread.asks.changed",
    "thread.captain.changed",
    "goals.changed",
    "swarms.changed",
    "subagents.changed",
  ]) {
    expect(Schema.is(C.WorkspaceChangedEvent)({ kind, threadId: "t" })).toBe(true);
    expect(Schema.is(C.ServerPushEvent)({ kind, threadId: "t" })).toBe(true);
    expect(Schema.is(C.ServerWsMessage)({ kind, threadId: "t" })).toBe(true);
    expect(Schema.is(C.WorkspaceChangedEvent)({ kind })).toBe(false);
  }
  expect(Schema.is(C.WorkspaceChangedEvent)({ kind: "folders.changed" })).toBe(true);
  expect(
    Schema.is(C.WorkspaceChangedEvent)({
      kind: "drive.changed",
      scope: "global",
      scopeId: "global",
    }),
  ).toBe(true);
  const bundle = {
    reviewId: "r",
    binding: { worktreePath: "/p", branch: null, headSha: "abc", treeHash: "def", dirty: false },
    status: "passed",
    checks: [],
    startedAt: "t",
  };
  const browserProof = {
    url: "/app",
    screenshotPath: "shot.png",
    capturedAt: "t",
    consoleErrorCount: 0,
    failedRequestCount: 0,
    consoleErrors: [],
    failedRequests: [],
  };
  for (const item of [bundle, { ...bundle, browserProof }])
    expect<unknown>(Schema.decodeUnknownSync(C.ProofBundle)(item)).toEqual(item);
});
