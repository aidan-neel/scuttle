import { describe, expect, it } from "bun:test";
import { EnvironmentId, type Thread } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { decidePendingMove } from "../../src/services/environment/pendingEnvironmentMovePlan.ts";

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

describe("decidePendingMove", () => {
  it("queues a different machine while a turn runs", () => {
    expect(decidePendingMove({ thread, target: WORKSTATION, isRunning: true, now: NOW })).toEqual({
      kind: "queue",
      pending: { to: WORKSTATION, queuedAt: NOW },
    });
  });

  it("replaces a queued machine with a newer pick", () => {
    expect(
      decidePendingMove({ thread: waiting, target: LAPTOP, isRunning: true, now: NOW }),
    ).toEqual({ kind: "queue", pending: { to: LAPTOP, queuedAt: NOW } });
  });

  it("cancels the queued move when the current machine is picked again", () => {
    expect(decidePendingMove({ thread: waiting, target: null, isRunning: true, now: NOW })).toEqual(
      {
        kind: "cancel",
      },
    );
  });

  it("leaves things alone when the pick matches the current or queued machine", () => {
    expect(decidePendingMove({ thread, target: null, isRunning: true, now: NOW }).kind).toBe(
      "unchanged",
    );
    expect(
      decidePendingMove({ thread: waiting, target: WORKSTATION, isRunning: true, now: NOW }).kind,
    ).toBe("unchanged");
  });

  it("moves at once when no turn runs", () => {
    const idle = { ...thread, status: { kind: "idle" as const } };
    expect(
      decidePendingMove({ thread: idle, target: WORKSTATION, isRunning: false, now: NOW }),
    ).toEqual({ kind: "move-now" });
  });
});
