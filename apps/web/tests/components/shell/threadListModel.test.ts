import { describe, expect, test } from "bun:test";
import type { Project, Thread } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { rowProjectMark } from "../../../src/components/shell/threadListModel.ts";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeThread, TEST_TIME } from "../../support/workspaceFixtures.ts";
import { localThreadRows } from "./fleetMock.ts";

const project = (id: string, isScratch = false): Project => ({
  id: ProjectId.make(id),
  name: id,
  path: `/repo/${id}`,
  defaultBranch: "main",
  isGitRepo: true,
  isScratch,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
});

const markOf = (thread: Thread, projects: ReadonlyArray<Project>) => {
  const [row] = localThreadRows({ ...createInitialWorkspaceState(), threads: [thread] });
  if (row === undefined) throw new Error("The thread has no row.");
  return rowProjectMark(projects, row);
};

describe("rowProjectMark", () => {
  test("marks a thread with its project", () => {
    const thread = makeThread("t1", { projectId: ProjectId.make("harbor"), projectName: "harbor" });
    expect(markOf(thread, [project("harbor")])).toMatchObject({ name: "harbor", isScratch: false });
  });

  test("marks a thread outside any project as scratch", () => {
    const thread = makeThread("t1", { projectId: ProjectId.make("scratch") });
    expect(markOf(thread, [project("scratch", true)]).isScratch).toBe(true);
  });

  test("uses the thread's own project name when the project is not on this machine", () => {
    const thread = makeThread("t1", {
      projectId: ProjectId.make("elsewhere"),
      projectName: "lighthouse",
    });
    expect(markOf(thread, [project("harbor")])).toEqual({ name: "lighthouse", isScratch: false });
  });
});
