import { describe, expect, test } from "bun:test";
import type { Thread } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { isOpenUserThread, selectSidebarThreads } from "../../src/lib/sidebarThreads.ts";

const makeThread = (id: string, projectId = "proj-1"): Thread => ({
  id: ThreadId.make(id),
  projectId: ProjectId.make(projectId),
  projectName: "Scuttle",
  title: `Thread ${id}`,
  runtime: "local",
  branch: "main",
  cwd: "/tmp/scuttle",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

const settled = (thread: Thread): Thread => ({
  ...thread,
  settledAt: "2026-12-02T00:00:00.000Z",
});

const noneSpawned = { agentThreadIds: new Set<string>(), delegatedThreadIds: new Set<string>() };

const ids = (threads: ReadonlyArray<Thread>) => threads.map((thread) => thread.id);

describe("isOpenUserThread", () => {
  test("keeps an unsettled thread the user started", () => {
    expect(isOpenUserThread(makeThread("a"), noneSpawned)).toBe(true);
  });

  test("drops a settled thread", () => {
    expect(isOpenUserThread(settled(makeThread("a")), noneSpawned)).toBe(false);
  });

  test("drops a bot's primary thread", () => {
    const spawned = { ...noneSpawned, agentThreadIds: new Set(["a"]) };

    expect(isOpenUserThread(makeThread("a"), spawned)).toBe(false);
  });

  test("drops a delegated child thread", () => {
    const spawned = { ...noneSpawned, delegatedThreadIds: new Set(["a"]) };

    expect(isOpenUserThread(makeThread("a"), spawned)).toBe(false);
  });

  test("drops a worker thread even before delegation links load", () => {
    const worker: Thread = {
      ...makeThread("worker-1"),
      worker: { parentThreadId: ThreadId.make("parent-1"), title: "Worker task" },
    };

    expect(isOpenUserThread(worker, noneSpawned)).toBe(false);
  });
});

test("drops a thread an agent started once its delegation is gone", () => {
  expect(isOpenUserThread({ ...makeThread("stand-in"), spawned: true }, noneSpawned)).toBe(false);
});

describe("selectSidebarThreads", () => {
  test("lists nothing when there are no threads", () => {
    expect(selectSidebarThreads([], noneSpawned, null)).toEqual([]);
  });

  test("lists nothing when every thread is settled", () => {
    expect(
      selectSidebarThreads([settled(makeThread("a")), settled(makeThread("b"))], noneSpawned, null),
    ).toEqual([]);
  });

  test("lists nothing when only bot and delegated threads are unsettled", () => {
    const spawned = {
      agentThreadIds: new Set(["bot"]),
      delegatedThreadIds: new Set(["child"]),
    };
    const result = selectSidebarThreads(
      [makeThread("bot"), makeThread("child"), settled(makeThread("done"))],
      spawned,
      null,
    );

    expect(result).toEqual([]);
  });

  test("lists only open user threads", () => {
    const spawned = { ...noneSpawned, delegatedThreadIds: new Set(["child"]) };
    const result = selectSidebarThreads(
      [makeThread("mine"), makeThread("child"), settled(makeThread("done"))],
      spawned,
      null,
    );

    expect(ids(result)).toEqual([ThreadId.make("mine")]);
  });

  test("lists nothing when the project filter matches no open thread", () => {
    const result = selectSidebarThreads(
      [makeThread("a", "proj-1")],
      noneSpawned,
      ProjectId.make("proj-2"),
    );

    expect(result).toEqual([]);
  });

  test("lists only the filtered project's open threads", () => {
    const result = selectSidebarThreads(
      [makeThread("a", "proj-1"), makeThread("b", "proj-2")],
      noneSpawned,
      ProjectId.make("proj-2"),
    );

    expect(ids(result)).toEqual([ThreadId.make("b")]);
  });
});
