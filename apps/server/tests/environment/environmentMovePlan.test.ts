import { describe, expect, it } from "bun:test";
import { EnvironmentId, type Project, type Thread } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import {
  formatEnvironmentHandoffNote,
  planEnvironmentMove,
} from "../../src/services/environment/environmentMovePlan.ts";

const WORKSTATION = { id: EnvironmentId.make("env-ws"), name: "workstation" };
const LAPTOP = { id: EnvironmentId.make("env-lt"), name: "laptop" };

const project: Project = {
  id: ProjectId.make("p1"),
  name: "repo",
  path: "/local/repo",
  isGitRepo: true,
  isScratch: false,
  defaultBranch: "main",
  createdAt: "2026-12-07T00:00:00.000Z",
  updatedAt: "2026-12-07T00:00:00.000Z",
};

const thread: Thread = {
  id: ThreadId.make("t1"),
  projectId: project.id,
  projectName: project.name,
  title: "Fix the build",
  runtime: "local",
  branch: "main",
  cwd: "/local/repo",
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "m" },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-12-07T00:00:00.000Z",
  updatedAt: "2026-12-07T00:00:00.000Z",
};

const existing = new Set(["/local/repo", "/local/other", "/local/wt"]);

const plan = (overrides: Partial<Parameters<typeof planEnvironmentMove>[0]>) =>
  planEnvironmentMove({
    thread,
    project,
    target: WORKSTATION,
    requestedCwd: undefined,
    isRunning: false,
    isLocalDirectory: (path) => existing.has(path),
    expandLocalPath: (path) => path,
    ...overrides,
  });

describe("planEnvironmentMove", () => {
  it("keeps the folder path when a thread moves to a linked machine without one", () => {
    expect(plan({})).toEqual({
      kind: "move",
      from: null,
      to: WORKSTATION,
      fromCwd: "/local/repo",
      toCwd: "/local/repo",
      runtime: "local",
    });
  });

  it("uses the requested workspace path on the target machine", () => {
    expect(plan({ requestedCwd: "/home/ada/repo" })).toMatchObject({ toCwd: "/home/ada/repo" });
  });

  it("rejects a move while a turn runs", () => {
    expect(plan({ isRunning: true })).toMatchObject({ kind: "rejected", reason: "conflict" });
  });

  it("rejects a move to the machine the thread already runs on", () => {
    expect(plan({ target: null })).toEqual({
      kind: "rejected",
      reason: "conflict",
      detail: "This thread already runs on This machine.",
    });
    const remote = { ...thread, environment: WORKSTATION };
    expect(plan({ thread: remote })).toMatchObject({ kind: "rejected", reason: "conflict" });
  });

  it("moves between two linked machines", () => {
    const remote = { ...thread, environment: WORKSTATION, cwd: "/home/ada/repo" };
    expect(plan({ thread: remote, target: LAPTOP })).toMatchObject({
      kind: "move",
      from: WORKSTATION,
      to: LAPTOP,
      toCwd: "/home/ada/repo",
    });
  });

  it("falls back to the project folder when coming back to a missing remote path", () => {
    const remote = { ...thread, environment: WORKSTATION, cwd: "/home/ada/repo" };
    expect(plan({ thread: remote, target: null })).toMatchObject({
      kind: "move",
      to: null,
      toCwd: "/local/repo",
    });
  });

  it("rejects coming back to a folder that does not exist here", () => {
    const remote = { ...thread, environment: WORKSTATION };
    expect(plan({ thread: remote, target: null, requestedCwd: "/nope" })).toEqual({
      kind: "rejected",
      reason: "invalid",
      detail: "Choose a folder on This machine: /nope doesn't exist here.",
    });
  });

  it("restores the worktree runtime after a round trip back into the same worktree", () => {
    const local: Thread = {
      ...thread,
      runtime: "worktree",
      worktreePath: "/local/wt",
      cwd: "/local/wt",
    };
    const away = plan({ thread: local, target: WORKSTATION, requestedCwd: "/home/ada/wt" });
    if (away.kind !== "move") throw new Error("expected a move");
    expect(away.runtime).toBe("local");

    const remote: Thread = {
      ...local,
      environment: WORKSTATION,
      runtime: away.runtime,
      cwd: away.toCwd,
    };
    expect(plan({ thread: remote, target: null, requestedCwd: "/local/wt" })).toMatchObject({
      runtime: "worktree",
    });
    expect(plan({ thread: remote, target: null, requestedCwd: "/local/other" })).toMatchObject({
      runtime: "local",
    });
  });
});

describe("formatEnvironmentHandoffNote", () => {
  it("puts the machine change ahead of the conversation summary", () => {
    const move = plan({ requestedCwd: "/home/ada/repo" });
    if (move.kind !== "move") throw new Error("expected a move");
    const note = formatEnvironmentHandoffNote(move, {
      summary: "## Goal / Focus\nShip it",
      workers: [],
      queuedCount: 0,
    });

    expect(note.split("\n").slice(0, 3)).toEqual([
      "# Environment handoff",
      "From: This machine, /local/repo",
      "To: workstation, /home/ada/repo",
    ]);
    expect(note.endsWith("## Goal / Focus\nShip it")).toBe(true);
  });
});
