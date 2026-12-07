import { describe, expect, test } from "bun:test";
import { EnvironmentId, type Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import {
  codeProjects,
  localScratchProject,
  resolveNewThreadTarget,
} from "../../../src/components/home/newThreadTarget.ts";
import { isScratchProjectId, threadProjectMark } from "../../../src/lib/scratchProjects.ts";
import { TEST_TIME } from "../../support/workspaceFixtures.ts";

const project = (id: string, extra: Partial<Project> = {}): Project => ({
  id: ProjectId.make(id),
  name: id,
  path: `/repo/${id}`,
  defaultBranch: "main",
  isGitRepo: true,
  isScratch: false,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
  ...extra,
});

const repo = project("repo");
const scratch = project("scratch", { name: "No project", isScratch: true, isGitRepo: false });
const remoteScratch = project("remote-scratch", {
  name: "No project",
  isScratch: true,
  isGitRepo: false,
  environment: { id: EnvironmentId.make("env-1"), name: "box" },
});

describe("resolveNewThreadTarget", () => {
  test("starts without a project when there is no code folder yet", () => {
    expect(
      resolveNewThreadTarget({ projects: [], selectedProjectId: null, scratchChosen: false }),
    ).toEqual({ kind: "scratch", project: null });
  });

  test("defaults to the first code folder rather than the scratch folder", () => {
    expect(
      resolveNewThreadTarget({
        projects: [scratch, repo],
        selectedProjectId: null,
        scratchChosen: false,
      }),
    ).toEqual({ kind: "project", project: repo });
  });

  test("keeps No project once it is picked, reusing the existing scratch project", () => {
    expect(
      resolveNewThreadTarget({
        projects: [repo, scratch],
        selectedProjectId: repo.id,
        scratchChosen: true,
      }),
    ).toEqual({ kind: "scratch", project: scratch });
  });

  test("treats a selected scratch project as No project", () => {
    expect(
      resolveNewThreadTarget({
        projects: [repo, scratch],
        selectedProjectId: scratch.id,
        scratchChosen: false,
      }),
    ).toEqual({ kind: "scratch", project: scratch });
  });
});

describe("scratch project lookups", () => {
  test("code folders leave out every scratch project", () => {
    expect(codeProjects([scratch, repo, remoteScratch])).toEqual([repo]);
  });

  test("the local scratch project ignores one on a linked machine", () => {
    expect(localScratchProject([remoteScratch])).toBeNull();
    expect(localScratchProject([remoteScratch, scratch])).toBe(scratch);
  });

  test("a thread in the scratch project gets the No project mark", () => {
    const projects = [repo, scratch];
    expect(isScratchProjectId(projects, scratch.id)).toBe(true);
    expect(threadProjectMark(projects, { projectId: repo.id, projectName: "repo" })).toEqual({
      name: "repo",
      isScratch: false,
    });
  });
});
