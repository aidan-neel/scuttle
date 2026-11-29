import { describe, expect, test } from "bun:test";
import type { DelegationLink, Thread } from "@scuttle/contracts";
import { AgentDelegationId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { buildSidebarThreadRows } from "@/lib/sidebarThreadRows.ts";

const makeThread = (id: string, overrides: Partial<Thread> = {}): Thread => ({
  id: ThreadId.make(id),
  projectId: ProjectId.make("proj-1"),
  projectName: "scuttle",
  title: id,
  runtime: "local",
  branch: "main",
  cwd: "/workspace/scuttle",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-11-28T00:00:00.000Z",
  updatedAt: "2026-11-28T00:00:00.000Z",
  ...overrides,
});

const link = (parent: string, child: string): DelegationLink => ({
  delegationId: AgentDelegationId.make(`d-${child}`),
  parentThreadId: ThreadId.make(parent),
  childThreadId: ThreadId.make(child),
  status: "running",
  title: "Fix the flaky test",
  role: "small",
  providerId: ProviderId.make("claude"),
  model: "claude-sonnet-5-5",
});

const parent = makeThread("parent");
const nestedWorker = makeThread("SCUT-1", { worker: { summary: "Fix the flaky test" } });
const orphanWorker = makeThread("SCUT-2", { worker: { summary: "Agent task" } });
const threads = [parent, nestedWorker, orphanWorker];
const links = [link("parent", "SCUT-1")];

const rowIds = (openTabThreadIds: ReadonlyArray<string>) =>
  buildSidebarThreadRows({
    threads,
    links,
    openTabThreadIds: new Set(openTabThreadIds),
    collapsedParents: new Set(),
  }).rows.map((row) => `${row.kind}:${row.thread.id}`);

describe("buildSidebarThreadRows", () => {
  test("hides every worker thread while none of them has an open tab", () => {
    expect(rowIds([])).toEqual(["thread:parent"]);
  });

  test("nests a worker under its parent only while the worker's tab is open", () => {
    expect(rowIds(["SCUT-1"])).toEqual(["thread:parent", "child:SCUT-1"]);
  });

  test("never shows a worker as a top-level row, even with an open tab and no visible parent", () => {
    const result = buildSidebarThreadRows({
      threads,
      links,
      openTabThreadIds: new Set(["SCUT-2"]),
      collapsedParents: new Set(),
    });
    expect(result.topLevel.map((thread) => thread.id)).toEqual([ThreadId.make("parent")]);
    expect(result.rows.map((row) => row.thread.id)).toEqual([ThreadId.make("parent")]);
  });

  test("counts only visible workers on the parent row and respects a collapsed parent", () => {
    const result = buildSidebarThreadRows({
      threads,
      links,
      openTabThreadIds: new Set(["SCUT-1"]),
      collapsedParents: new Set(["parent"]),
    });
    expect(result.rows).toEqual([
      {
        kind: "thread",
        thread: parent,
        subagentCount: 1,
        subagentRunningCount: 1,
        expanded: false,
      },
    ]);
  });
});
