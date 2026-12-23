import { describe, expect, test } from "bun:test";
import type { Project, Thread } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { groupRowsByProject } from "../../../src/components/shell/threadListModel.ts";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeThread, TEST_TIME } from "../../support/workspaceFixtures.ts";
import { localThreadRows } from "./fleetMock.ts";

const project = (id: string, overrides: Partial<Project> = {}): Project => ({
  id: ProjectId.make(id),
  name: id,
  path: `/repo/${id}`,
  defaultBranch: "main",
  isGitRepo: true,
  isScratch: false,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
  ...overrides,
});

const threadIn = (projectId: string, id: string) =>
  makeThread(id, { projectId: ProjectId.make(projectId) });

const groups = (threads: ReadonlyArray<Thread>, projects: ReadonlyArray<Project>) =>
  groupRowsByProject(
    localThreadRows({ ...createInitialWorkspaceState(), threads: [...threads] }),
    projects,
  ).map(({ name, isScratch, rows }) => ({
    name,
    isScratch,
    threads: rows.map((row) => String(row.thread.id)),
  }));

describe("groupRowsByProject", () => {
  test("leaves out a project that has no threads", () => {
    expect(groups([threadIn("busy", "t1")], [project("empty"), project("busy")])).toEqual([
      { name: "busy", isScratch: false, threads: ["t1"] },
    ]);
  });

  test("has no groups at all when there are no threads", () => {
    expect(groups([], [project("empty"), project("scratch", { isScratch: true })])).toEqual([]);
  });

  test("gathers scratch threads and threads of unknown projects under No project, last", () => {
    const threads = [
      threadIn("scratch", "loose"),
      threadIn("removed", "orphan"),
      threadIn("busy", "t1"),
    ];
    const projects = [
      project("scratch", { name: "Scratch folder", isScratch: true }),
      project("busy"),
    ];

    expect(groups(threads, projects)).toEqual([
      { name: "busy", isScratch: false, threads: ["t1"] },
      { name: "No project", isScratch: true, threads: ["loose", "orphan"] },
    ]);
  });
});
