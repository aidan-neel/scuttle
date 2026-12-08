import { describe, expect, test } from "bun:test";
import { EnvironmentId, type Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import {
  codeProjects,
  FOLLOW_PROJECT,
  newThreadEnvironment,
  projectsOn,
  resolveNewThreadTarget,
  scratchProjectOn,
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
const BOX = { id: EnvironmentId.make("env-1"), name: "box" };
const remoteScratch = project("remote-scratch", {
  name: "No project",
  isScratch: true,
  isGitRepo: false,
  environment: BOX,
});
const remoteRepo = project("remote-repo", { environment: BOX });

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
    expect(scratchProjectOn([remoteScratch], null)).toBeNull();
    expect(scratchProjectOn([remoteScratch, scratch], null)).toBe(scratch);
  });

  test("the scratch project on a linked machine is found by that machine", () => {
    expect(scratchProjectOn([scratch, remoteScratch], BOX)).toBe(remoteScratch);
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

describe("new thread environment", () => {
  const all = [repo, scratch, remoteRepo, remoteScratch];

  test("follows the selected project's machine until one is picked", () => {
    expect(newThreadEnvironment(FOLLOW_PROJECT, all, remoteRepo.id)).toEqual(BOX);
    expect(newThreadEnvironment(FOLLOW_PROJECT, all, repo.id)).toBeNull();
    expect(newThreadEnvironment(FOLLOW_PROJECT, all, null)).toBeNull();
  });

  test("a picked machine wins over the selected project's", () => {
    expect(newThreadEnvironment({ kind: "chosen", binding: null }, all, remoteRepo.id)).toBeNull();
    expect(newThreadEnvironment({ kind: "chosen", binding: BOX }, all, repo.id)).toEqual(BOX);
  });

  test("lists only the projects on the picked machine", () => {
    expect(projectsOn(all, BOX)).toEqual([remoteRepo, remoteScratch]);
    expect(projectsOn(all, null)).toEqual([repo, scratch]);
  });

  test("a project selected on another machine falls back to that machine's first project", () => {
    expect(
      resolveNewThreadTarget({
        projects: projectsOn(all, BOX),
        selectedProjectId: repo.id,
        scratchChosen: false,
      }),
    ).toEqual({ kind: "project", project: remoteRepo });
  });

  test("No project on a linked machine leaves the scratch project to be ensured there", () => {
    expect(
      resolveNewThreadTarget({
        projects: projectsOn(all, BOX),
        selectedProjectId: null,
        scratchChosen: true,
      }),
    ).toEqual({ kind: "scratch", project: null });
  });
});
