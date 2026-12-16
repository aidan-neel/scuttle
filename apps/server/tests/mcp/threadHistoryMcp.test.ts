import { describe, expect, it } from "bun:test";
import {
  insertHistoryAgent,
  insertHistoryProject,
  insertHistoryThread,
  insertHistoryTurn,
  insertHistoryWorkerDelegation,
} from "../support/threadHistoryFixtures.ts";
import {
  historyTurnPositions as positions,
  seedHistoryTurns as seedTurns,
  useHistoryMcpApp as useHistoryApp,
} from "../support/threadHistoryMcpSupport.ts";

describe("scuttle_thread_list history filters and cursor pagination", () => {
  const setup = useHistoryApp();

  it("walks every page with nextCursor, includes turnCount, and previews threads", async () => {
    const projectId = `p-list-${crypto.randomUUID()}`;
    const { db, call } = await setup(projectId);
    insertHistoryProject(db, projectId, "History");
    insertHistoryThread(db, {
      id: `${projectId}-t1`,
      projectId,
      title: "Alpha deployment",
      updatedAt: "2026-12-10T10:00:00.000Z",
    });
    insertHistoryThread(db, {
      id: `${projectId}-t2`,
      projectId,
      title: "Alpha worker",
      updatedAt: "2026-12-10T09:00:00.000Z",
      branch: "fix/alpha",
    });
    insertHistoryThread(db, {
      id: `${projectId}-t3`,
      projectId,
      title: "Beta archived notes",
      updatedAt: "2026-12-09T08:00:00.000Z",
      archivedAt: "2026-12-09T09:00:00.000Z",
    });
    insertHistoryThread(db, {
      id: `${projectId}-t4`,
      projectId,
      title: "Gamma",
      updatedAt: "2026-12-08T07:00:00.000Z",
    });
    insertHistoryTurn(db, {
      id: `${projectId}-turn-1`,
      threadId: `${projectId}-t1`,
      seq: 1,
      userMessage: "prompt",
      assistantMessage: "reply",
      startedAt: "2026-12-10T10:00:00.000Z",
    });
    insertHistoryTurn(db, {
      id: `${projectId}-turn-2`,
      threadId: `${projectId}-t1`,
      seq: 2,
      userMessage: "prompt 2",
      assistantMessage: "reply 2",
      startedAt: "2026-12-10T10:01:00.000Z",
    });
    insertHistoryTurn(db, {
      id: `${projectId}-turn-3`,
      threadId: `${projectId}-t2`,
      seq: 1,
      userMessage: "worker prompt",
      assistantMessage: "worker reply",
      startedAt: "2026-12-10T09:00:00.000Z",
    });

    const ids: Array<string> = [];
    let page = await call("scuttle_thread_list", { limit: 1 });
    expect(page.projectId).toBe(projectId);
    expect(page.totalCount).toBe(4);
    expect(page.hasMore).toBe(true);
    expect(typeof page.nextCursor).toBe("string");
    while (true) {
      const threads = page.threads as ReadonlyArray<Record<string, unknown>>;
      ids.push(String(threads[0]?.id));
      if (page.hasMore !== true) break;
      page = await call("scuttle_thread_list", {
        limit: 1,
        cursor: String(page.nextCursor),
      });
    }
    expect(ids).toEqual([
      `${projectId}-t1`,
      `${projectId}-t2`,
      `${projectId}-t3`,
      `${projectId}-t4`,
    ]);
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();

    const all = await call("scuttle_thread_list", { limit: 10 });
    const allThreads = all.threads as ReadonlyArray<Record<string, unknown>>;
    expect(allThreads.map((thread) => thread.turnCount)).toEqual([2, 1, 0, 0]);
    expect(allThreads[0]?.link).toContain(`${projectId}-t1`);
  });

  it("filters by since/until, threadRole, agentId, archived, query, and allProjects", async () => {
    const projectId = `p-filter-${crypto.randomUUID()}`;
    const otherProject = `p-other-${crypto.randomUUID()}`;
    const { db, call } = await setup(projectId);
    insertHistoryProject(db, projectId, "History");
    insertHistoryProject(db, otherProject, "Other");
    insertHistoryThread(db, {
      id: `${projectId}-primary-a`,
      projectId,
      title: "Alpha deployment",
      updatedAt: "2026-12-10T10:00:00.000Z",
    });
    insertHistoryAgent(db, {
      id: "agent-a",
      projectId,
      primaryThreadId: `${projectId}-primary-a`,
    });
    insertHistoryThread(db, {
      id: `${projectId}-worker-a`,
      projectId,
      title: "Alpha worker",
      updatedAt: "2026-12-10T09:00:00.000Z",
      branch: "fix/alpha",
    });
    insertHistoryWorkerDelegation(db, {
      id: "del-a",
      agentId: "agent-a",
      parentThreadId: `${projectId}-primary-a`,
      childThreadId: `${projectId}-worker-a`,
      title: "Alpha worker",
    });
    insertHistoryThread(db, {
      id: `${projectId}-archived`,
      projectId,
      title: "Beta archived notes",
      updatedAt: "2026-12-09T08:00:00.000Z",
      archivedAt: "2026-12-09T09:00:00.000Z",
    });
    insertHistoryThread(db, {
      id: `${projectId}-primary-b`,
      projectId,
      title: "Gamma",
      updatedAt: "2026-12-08T07:00:00.000Z",
    });
    insertHistoryAgent(db, {
      id: "agent-b",
      projectId,
      primaryThreadId: `${projectId}-primary-b`,
    });
    insertHistoryThread(db, {
      id: `${otherProject}-cross`,
      projectId: otherProject,
      projectName: "Other",
      title: "CrossProjectUnique history",
      updatedAt: "2026-12-07T07:00:00.000Z",
    });

    const idsOf = async (args: Record<string, unknown>) => {
      const result = await call("scuttle_thread_list", { limit: 20, ...args });
      return (result.threads as ReadonlyArray<Record<string, unknown>>).map((thread) =>
        String(thread.id),
      );
    };

    expect(await idsOf({ since: "2026-12-10T00:00:00Z", until: "2026-12-10T23:59:59Z" })).toEqual([
      `${projectId}-primary-a`,
      `${projectId}-worker-a`,
    ]);
    expect(await idsOf({ threadRole: "agent-primary" })).toEqual([
      `${projectId}-primary-a`,
      `${projectId}-primary-b`,
    ]);
    expect(await idsOf({ threadRole: "worker" })).toEqual([`${projectId}-worker-a`]);
    expect(await idsOf({ threadRole: "thread" })).toEqual([`${projectId}-archived`]);
    expect(await idsOf({ agentId: "agent-a" })).toEqual([
      `${projectId}-primary-a`,
      `${projectId}-worker-a`,
    ]);
    expect(await idsOf({ agentId: "agent-b" })).toEqual([`${projectId}-primary-b`]);
    expect(await idsOf({ archived: "active" })).toEqual([
      `${projectId}-primary-a`,
      `${projectId}-worker-a`,
      `${projectId}-primary-b`,
    ]);
    expect(await idsOf({ archived: "only" })).toEqual([`${projectId}-archived`]);
    expect(await idsOf({ query: "alpha" })).toEqual([
      `${projectId}-primary-a`,
      `${projectId}-worker-a`,
    ]);
    expect(await idsOf({ query: "beta" })).toEqual([`${projectId}-archived`]);
    expect(await idsOf({ query: "fix/alpha" })).toEqual([`${projectId}-worker-a`]);

    const cross = await call("scuttle_thread_list", {
      allProjects: true,
      query: "CrossProjectUnique",
      limit: 20,
    });
    expect(cross.projectId).toBeNull();
    expect(
      (cross.threads as ReadonlyArray<Record<string, unknown>>).map((thread) => String(thread.id)),
    ).toEqual([`${otherProject}-cross`]);
    expect(cross.totalCount).toBe(1);
  });
});

describe("scuttle_thread_read history pagination and views", () => {
  const setup = useHistoryApp();

  it("paginates backward with beforePosition and forward with afterPosition", async () => {
    const projectId = `p-read-${crypto.randomUUID()}`;
    const threadId = `${projectId}-thread`;
    const { db, call } = await setup(projectId);
    seedTurns(db, projectId, threadId);

    const latest = await call("scuttle_thread_read", { threadId, turnLimit: 2 });
    expect(positions(latest)).toEqual([4, 5]);
    expect(latest).toMatchObject({
      totalTurns: 5,
      hasMore: true,
      earlierPosition: 4,
      nextPosition: null,
    });

    const before = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 2,
      beforePosition: latest.earlierPosition,
    });
    expect(positions(before)).toEqual([2, 3]);
    expect(before).toMatchObject({
      totalTurns: 5,
      hasMore: true,
      earlierPosition: 2,
      nextPosition: 3,
    });

    const oldest = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 2,
      beforePosition: before.earlierPosition,
    });
    expect(positions(oldest)).toEqual([1]);
    expect(oldest).toMatchObject({
      totalTurns: 5,
      hasMore: false,
      earlierPosition: null,
      nextPosition: 1,
    });

    const firstForward = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 2,
      afterPosition: -1,
    });
    expect(positions(firstForward)).toEqual([1, 2]);
    expect(firstForward).toMatchObject({
      totalTurns: 5,
      hasMore: true,
      earlierPosition: null,
      nextPosition: 2,
    });

    const nextForward = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 2,
      afterPosition: firstForward.nextPosition,
    });
    expect(positions(nextForward)).toEqual([3, 4]);
    expect(nextForward).toMatchObject({
      totalTurns: 5,
      hasMore: true,
      earlierPosition: 3,
      nextPosition: 4,
    });

    const lastForward = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 2,
      afterPosition: nextForward.nextPosition,
    });
    expect(positions(lastForward)).toEqual([5]);
    expect(lastForward).toMatchObject({
      totalTurns: 5,
      hasMore: false,
      earlierPosition: 5,
      nextPosition: null,
    });
  });

  it("rejects passing both beforePosition and afterPosition", async () => {
    const projectId = `p-both-${crypto.randomUUID()}`;
    const threadId = `${projectId}-thread`;
    const { db, call } = await setup(projectId);
    seedTurns(db, projectId, threadId);

    await expect(
      call("scuttle_thread_read", { threadId, beforePosition: 4, afterPosition: 1 }),
    ).rejects.toThrow("not both");
  });

  it("supports messages and activity views while preserving compact behavior", async () => {
    const projectId = `p-view-${crypto.randomUUID()}`;
    const threadId = `${projectId}-thread`;
    const { db, call } = await setup(projectId);
    seedTurns(db, projectId, threadId);

    const messages = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 1,
      view: "messages",
    });
    const messageTurn = (messages.turns as ReadonlyArray<Record<string, unknown>>)[0];
    expect(messageTurn?.userMessage).toBe("prompt 5");
    expect(messageTurn?.assistantMessage).toBe("reply 5");
    expect(messageTurn?.activityCount).toBe(1);
    expect(messageTurn).not.toHaveProperty("activities");
    expect(messageTurn).not.toHaveProperty("thinkingText");
    expect(messageTurn).not.toHaveProperty("approvals");
    expect(messageTurn).toHaveProperty("startedAt");
    expect(messageTurn).toHaveProperty("modelSelection");
    expect(messageTurn).toHaveProperty("costUsd");

    const summary = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 1,
      view: "messages",
      includeActivities: "summary",
    });
    const summaryTurn = (summary.turns as ReadonlyArray<Record<string, unknown>>)[0];
    expect(summaryTurn).not.toHaveProperty("thinkingText");
    expect(summaryTurn?.activities).toEqual([
      { kind: "command", label: "Activity 5", status: "completed" },
    ]);

    const activity = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 1,
      beforePosition: 2,
      view: "activity",
    });
    const activityTurn = (activity.turns as ReadonlyArray<Record<string, unknown>>)[0];
    expect(activityTurn?.position).toBe(1);
    expect(activityTurn?.thinkingText).toBe("thinking 1");
    expect(activityTurn?.activities).toHaveLength(2);
    expect(activityTurn?.approvals).toHaveLength(1);

    const legacyFull = await call("scuttle_thread_read", { threadId, turnLimit: 1 });
    const legacyTurn = (legacyFull.turns as ReadonlyArray<Record<string, unknown>>)[0];
    expect(legacyTurn?.thinkingText).toBe("thinking 5");
    expect(legacyTurn?.activities).toHaveLength(1);

    const compact = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 1,
      compact: true,
    });
    const compactTurn = (compact.turns as ReadonlyArray<Record<string, unknown>>)[0];
    expect(compactTurn).not.toHaveProperty("thinkingText");
    expect(compactTurn).not.toHaveProperty("activities");
    expect(compactTurn?.activityCount).toBe(1);

    const compactSummary = await call("scuttle_thread_read", {
      threadId,
      turnLimit: 1,
      beforePosition: 2,
      compact: true,
      includeActivities: "summary",
    });
    const compactSummaryTurn = (compactSummary.turns as ReadonlyArray<Record<string, unknown>>)[0];
    expect(compactSummaryTurn?.assistantMessage).toBe("FINAL 1");
    expect(compactSummaryTurn?.activities).toEqual([
      { kind: "command", label: "Command 1", status: "completed" },
    ]);
  });

  it("truncates with maxCharsPerTurn and continues text with turnId and textOffset", async () => {
    const projectId = `p-text-${crypto.randomUUID()}`;
    const threadId = `${projectId}-thread`;
    const turnId = `${threadId}-turn-1`;
    const assistantText = "A".repeat(650);
    const userText = "U".repeat(500);
    const { db, call } = await setup(projectId);
    insertHistoryProject(db, projectId, "History");
    insertHistoryThread(db, {
      id: threadId,
      projectId,
      title: "Long turn",
      updatedAt: "2026-12-10T10:00:00.000Z",
    });
    insertHistoryTurn(db, {
      id: turnId,
      threadId,
      seq: 1,
      userMessage: userText,
      assistantMessage: assistantText,
      startedAt: "2026-12-10T10:00:00.000Z",
    });

    const firstPage = await call("scuttle_thread_read", {
      threadId,
      maxCharsPerTurn: 200,
    });
    const firstTurn = (firstPage.turns as ReadonlyArray<Record<string, unknown>>)[0];
    expect(firstTurn).toMatchObject({
      position: 1,
      userTruncated: true,
      assistantTruncated: true,
      textTruncated: true,
      nextTextOffset: 200,
    });
    expect(String(firstTurn?.userMessage)).toHaveLength(200);
    expect(String(firstTurn?.assistantMessage)).toHaveLength(200);

    const chunks: Array<string> = [String(firstTurn?.assistantMessage)];
    let offset = Number(firstTurn?.nextTextOffset);
    while (offset > 0) {
      const continued = await call("scuttle_thread_read", {
        threadId,
        turnId,
        textOffset: offset,
        maxCharsPerTurn: 200,
      });
      const turn = (continued.turns as ReadonlyArray<Record<string, unknown>>)[0];
      chunks.push(String(turn?.assistantMessage));
      offset = turn?.textTruncated === true ? Number(turn.nextTextOffset) : 0;
    }
    expect(chunks.join("")).toBe(assistantText);

    const defaultCapThread = `${projectId}-default-cap`;
    insertHistoryThread(db, {
      id: defaultCapThread,
      projectId,
      title: "Very long turn",
      updatedAt: "2026-12-10T09:00:00.000Z",
    });
    insertHistoryTurn(db, {
      id: `${defaultCapThread}-turn-1`,
      threadId: defaultCapThread,
      seq: 1,
      userMessage: "prompt",
      assistantMessage: "B".repeat(8_500),
      startedAt: "2026-12-10T09:00:00.000Z",
    });
    const defaultCap = await call("scuttle_thread_read", {
      threadId: defaultCapThread,
      turnId: `${defaultCapThread}-turn-1`,
    });
    const defaultCapTurn = (defaultCap.turns as ReadonlyArray<Record<string, unknown>>)[0];
    expect(String(defaultCapTurn?.assistantMessage)).toHaveLength(8_000);
    expect(defaultCapTurn).toMatchObject({
      assistantTruncated: true,
      textTruncated: true,
      nextTextOffset: 8_000,
    });
  });
});
