import { describe, expect, it } from "bun:test";
import { EnvironmentId, type Thread } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import {
  decidePendingMove,
  decidePendingMoveFailure,
  mergeAfterPendingMove,
} from "../../src/services/environment/pendingEnvironmentMovePlan.ts";

const WORKSTATION = { id: EnvironmentId.make("env-ws"), name: "workstation" };
const LAPTOP = { id: EnvironmentId.make("env-lt"), name: "laptop" };
const NOW = "2026-12-09T00:00:00.000Z";

const thread: Thread = {
  id: ThreadId.make("t1"),
  projectId: ProjectId.make("p1"),
  projectName: "repo",
  title: "Fix the build",
  runtime: "local",
  branch: "main",
  cwd: "/local/repo",
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "m" },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "running", startedAt: NOW, phase: "working" },
  createdAt: NOW,
  updatedAt: NOW,
};

const waiting = { ...thread, pendingEnvironmentMove: { to: WORKSTATION, queuedAt: NOW } };

const pick = (input: Omit<Parameters<typeof decidePendingMove>[0], "folder">, targetCwd?: string) =>
  decidePendingMove({ ...input, folder: targetCwd === undefined ? {} : { targetCwd } });

describe("decidePendingMove", () => {
  it("keeps the picked folder and queues again when only the folder changes", () => {
    const repick = { thread: waiting, target: WORKSTATION, isRunning: true, now: NOW };

    expect(pick(repick, "/srv/repo")).toEqual({
      kind: "queue",
      pending: { to: WORKSTATION, queuedAt: NOW, targetCwd: "/srv/repo" },
    });
  });

  it("queues a different machine while a turn runs", () => {
    expect(pick({ thread, target: WORKSTATION, isRunning: true, now: NOW })).toEqual({
      kind: "queue",
      pending: { to: WORKSTATION, queuedAt: NOW },
    });
  });

  it("replaces a queued machine with a newer pick", () => {
    expect(pick({ thread: waiting, target: LAPTOP, isRunning: true, now: NOW })).toEqual({
      kind: "queue",
      pending: { to: LAPTOP, queuedAt: NOW },
    });
  });

  it("cancels the queued move when the current machine is picked again", () => {
    expect(pick({ thread: waiting, target: null, isRunning: true, now: NOW })).toEqual({
      kind: "cancel",
    });
  });

  it("leaves things alone when the pick matches the current or queued machine", () => {
    expect(pick({ thread, target: null, isRunning: true, now: NOW }).kind).toBe("unchanged");
    expect(pick({ thread: waiting, target: WORKSTATION, isRunning: true, now: NOW }).kind).toBe(
      "unchanged",
    );
  });

  it("moves at once when no turn runs", () => {
    const idle = { ...thread, status: { kind: "idle" as const } };
    expect(pick({ thread: idle, target: WORKSTATION, isRunning: false, now: NOW })).toEqual({
      kind: "move-now",
    });
  });
});

describe("deciding what a failed waiting move does", () => {
  const delaysMs = [2_000, 5_000];
  const unreachable = {
    kind: "transient",
    detail: "Could not check linked environments.",
  } as const;

  it("retries an unreachable directory after the next delay", () => {
    expect(decidePendingMoveFailure({ failure: unreachable, attempt: 0, delaysMs })).toEqual({
      kind: "retrying",
      detail: unreachable.detail,
      delayMs: 2_000,
    });
    expect(decidePendingMoveFailure({ failure: unreachable, attempt: 1, delaysMs })).toMatchObject({
      kind: "retrying",
      delayMs: 5_000,
    });
  });

  it("gives up once the delays run out", () => {
    expect(decidePendingMoveFailure({ failure: unreachable, attempt: 2, delaysMs })).toEqual({
      kind: "rejected",
      detail: "Could not check linked environments. Gave up after 3 tries.",
    });
  });

  it("rejects a definite no at once", () => {
    const unlinked = { kind: "rejected", detail: "Environment is not linked." } as const;
    expect(decidePendingMoveFailure({ failure: unlinked, attempt: 0, delaysMs })).toEqual(unlinked);
  });
});

describe("what a waiting move does with the queue once it applies", () => {
  it("drains when either the attempt or the recorded move asks for it", () => {
    expect(mergeAfterPendingMove("drain", undefined)).toBe("drain");
    expect(mergeAfterPendingMove("hold", "drain")).toBe("drain");
    expect(mergeAfterPendingMove("drain", "hold")).toBe("drain");
  });

  it("holds when neither asks for the queue", () => {
    expect(mergeAfterPendingMove("hold", undefined)).toBe("hold");
    expect(mergeAfterPendingMove("hold", "hold")).toBe("hold");
  });
});
