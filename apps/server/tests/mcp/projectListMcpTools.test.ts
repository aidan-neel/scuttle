import { describe, expect, it } from "bun:test";
import { EnvironmentId, Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { BOTS_MCP_TOOLS } from "../../src/mcp/botsMcpServer.ts";
import { SCUTTLE_MCP_TOOL_NAMES, SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import {
  dispatchProjectMcpTool,
  type ProjectMcpDeps,
  PROJECT_MCP_TOOL_NAMES,
} from "../../src/mcp/projectMcpTools.ts";
import { listSessionTools, searchTools } from "../../src/mcp/sessionTools.ts";
import { session } from "../support/threadOrchestrationHarness.ts";

const decodeProject = Schema.decodeUnknownSync(Project);

const fakeProject = (overrides: Partial<Project> = {}) =>
  decodeProject({
    id: ProjectId.make("project-1"),
    name: "repo",
    path: "/home/ada/repo",
    isGitRepo: false,
    isScratch: false,
    defaultBranch: "main",
    createdAt: "2026-12-16T00:00:00.000Z",
    updatedAt: "2026-12-16T00:00:00.000Z",
    ...overrides,
  });

const listDeps = (projects: ReadonlyArray<Project>): ProjectMcpDeps => ({
  listProjects: async () => projects,
  createProject: async () => {
    throw new Error("not used");
  },
  addGitProject: async () => {
    throw new Error("not used");
  },
});

const allProjects = [
  fakeProject({ id: ProjectId.make("local-1"), name: "Local repo", path: "/home/ada/repo" }),
  fakeProject({
    id: ProjectId.make("remote-1"),
    name: "Remote repo",
    path: "/srv/remote",
    environment: { id: EnvironmentId.make("env-1"), name: "workstation" },
  }),
  fakeProject({ id: ProjectId.make("missing-1"), folderMissing: true, isGitRepo: true }),
  fakeProject({
    id: ProjectId.make("scratch-local"),
    name: "No project",
    path: "/home/ada/.scuttle/scratch",
    isScratch: true,
  }),
  fakeProject({
    id: ProjectId.make("scratch-remote"),
    name: "No project",
    path: "~/.scuttle/scratch",
    isScratch: true,
    environment: { id: EnvironmentId.make("env-2"), name: "laptop" },
  }),
];

const decodeProjectList = Schema.decodeUnknownSync(
  Schema.Struct({
    projects: Schema.Array(
      Schema.Struct({
        projectId: Schema.String,
        name: Schema.String,
        path: Schema.String,
        isGitRepo: Schema.Boolean,
        defaultBranch: Schema.String,
        isScratch: Schema.Boolean,
        folderMissing: Schema.Boolean,
        environment: Schema.optionalKey(Schema.Struct({ id: Schema.String, name: Schema.String })),
      }),
    ),
  }),
);

const projectIds = async (args: Record<string, unknown>, deps: ProjectMcpDeps) =>
  decodeProjectList(
    await dispatchProjectMcpTool("scuttle_project_list", args, session, deps),
  ).projects.map((project) => project.projectId);

describe("scuttle_project_list", () => {
  it("is registered in the catalog, discoverable, and not preloaded for any session kind", () => {
    expect(SCUTTLE_MCP_TOOL_NAMES).toContain("scuttle_project_list");
    expect(PROJECT_MCP_TOOL_NAMES).toEqual(["scuttle_project_create", "scuttle_project_list"]);
    expect(BOTS_MCP_TOOLS.map((tool) => tool.name)).not.toContain("scuttle_project_list");

    const found = searchTools(SCUTTLE_MCP_TOOLS, { query: "list projects" }).tools.map(
      (tool) => tool.name,
    );
    expect(found[0]).toBe("scuttle_project_list");

    for (const claims of [
      {},
      { agentId: "agent-1" },
      { agentId: "agent-1", delegationId: "d-1" },
    ]) {
      expect(listSessionTools(SCUTTLE_MCP_TOOLS, claims).map((tool) => tool.name)).not.toContain(
        "scuttle_project_list",
      );
    }
  });

  it("lists all non-scratch projects by default with their fields", async () => {
    const deps = listDeps(allProjects);
    const result = decodeProjectList(
      await dispatchProjectMcpTool("scuttle_project_list", {}, session, deps),
    );

    expect(result.projects.map((project) => project.projectId)).toEqual([
      "local-1",
      "remote-1",
      "missing-1",
    ]);
    expect(result.projects[0]).toEqual({
      projectId: "local-1",
      name: "Local repo",
      path: "/home/ada/repo",
      isGitRepo: false,
      defaultBranch: "main",
      isScratch: false,
      folderMissing: false,
    });
    expect(result.projects[1]).toMatchObject({
      projectId: "remote-1",
      environment: { id: "env-1", name: "workstation" },
    });
    expect(result.projects[2]?.folderMissing).toBe(true);
  });

  it("filters by includeScratch and environmentId including for delegated workers", async () => {
    const deps = listDeps(allProjects);

    const withScratch = await dispatchProjectMcpTool(
      "scuttle_project_list",
      { includeScratch: true },
      { ...session, delegationId: "d-1" },
      deps,
    );
    expect(decodeProjectList(withScratch).projects.map((project) => project.projectId)).toEqual([
      "local-1",
      "remote-1",
      "missing-1",
      "scratch-local",
      "scratch-remote",
    ]);

    expect(await projectIds({ environmentId: null }, deps)).toEqual(["local-1", "missing-1"]);
    expect(await projectIds({ environmentId: null, includeScratch: true }, deps)).toEqual([
      "local-1",
      "missing-1",
      "scratch-local",
    ]);
    expect(await projectIds({ environmentId: "env-2", includeScratch: true }, deps)).toEqual([
      "scratch-remote",
    ]);
  });

  it("rejects malformed arguments", async () => {
    const deps = listDeps(allProjects);
    for (const args of [
      { includeScratch: "yes" },
      { environmentId: 3 },
      { environmentId: "" },
      { extra: true },
    ]) {
      await expect(
        dispatchProjectMcpTool("scuttle_project_list", args, session, deps),
      ).rejects.toThrow();
    }
  });
});
