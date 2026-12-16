import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { CloudProjectId, Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { BOTS_MCP_TOOLS } from "../../src/mcp/botsMcpServer.ts";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { SCUTTLE_MCP_TOOL_NAMES, SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import {
  dispatchProjectMcpTool,
  type ProjectMcpDeps,
  PROJECT_MCP_TOOL_NAMES,
} from "../../src/mcp/projectMcpTools.ts";
import { createScuttleMcpHandler } from "../../src/mcp/ScuttleMcpServer.ts";
import { listSessionTools, searchTools } from "../../src/mcp/sessionTools.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import {
  describeScuttleToolApproval,
  isAskModeAllowedScuttleTool,
} from "../../src/providers/scuttleToolApproval.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { makeFakeCloud, runCloudApp } from "../cloud/cloudHarness.ts";
import { serveBareRepo } from "../cloud/fakeProjectsCloud.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { useSharedApp } from "../support/sharedApp.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { session } from "../support/threadOrchestrationHarness.ts";

const decodeProject = Schema.decodeUnknownSync(Project);

const decodeToolResult = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({
      isError: Schema.Boolean,
      content: Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.String })),
      structuredContent: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  }),
);

const decodeToolSearch = Schema.decodeUnknownSync(
  Schema.Struct({
    tools: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
);

const decodeRecord = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown));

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

const recordingDeps = () => {
  const calls: Array<{ readonly kind: "folder" | "git"; readonly input: unknown }> = [];
  const deps: ProjectMcpDeps = {
    listProjects: async () => [],
    createProject: async (input) => {
      calls.push({ kind: "folder", input });
      return fakeProject({
        path: input.path,
        name: NodePath.basename(input.path),
        ...(input.environmentId
          ? { environment: { id: input.environmentId, name: "workstation" } }
          : {}),
      });
    },
    addGitProject: async (input) => {
      calls.push({ kind: "git", input });
      return {
        kind: "installed",
        project: fakeProject({ isGitRepo: true }),
        cloudProject: {
          id: CloudProjectId.make("github:ada/repo"),
          name: "repo",
          repoUrl: input.repoUrl,
          githubRepo: "ada/repo",
          defaultBranch: "main",
          updatedAt: "2026-12-16T00:00:00.000Z",
        },
        action: "cloned",
        synced: false,
      };
    },
  };
  return { calls, deps };
};

describe("scuttle_project_create discovery and permissions", () => {
  it("is registered in the catalog, discoverable, and not preloaded for any session kind", () => {
    expect(SCUTTLE_MCP_TOOL_NAMES).toContain("scuttle_project_create");
    expect(PROJECT_MCP_TOOL_NAMES).toContain("scuttle_project_create");

    const found = searchTools(SCUTTLE_MCP_TOOLS, {
      query: "create project folder git remote",
    }).tools.map((tool) => tool.name);
    expect(found[0]).toBe("scuttle_project_create");

    for (const claims of [
      {},
      { agentId: "agent-1" },
      { agentId: "agent-1", delegationId: "d-1" },
    ]) {
      expect(listSessionTools(SCUTTLE_MCP_TOOLS, claims).map((tool) => tool.name)).not.toContain(
        "scuttle_project_create",
      );
    }
    expect(BOTS_MCP_TOOLS.map((tool) => tool.name)).not.toContain("scuttle_project_create");
  });

  it("needs approval, stays out of ask mode, and keeps delegated workers out", async () => {
    expect(
      isAskModeAllowedScuttleTool("mcp__scuttle__scuttle_project_create", {
        source: { kind: "folder", path: "/home/ada/repo" },
      }),
    ).toBe(false);
    expect(
      isAskModeAllowedScuttleTool("mcp__scuttle__scuttle_tool_call", {
        name: "scuttle_project_create",
        arguments: { source: { kind: "folder", path: "/home/ada/repo" } },
      }),
    ).toBe(false);
    expect(
      describeScuttleToolApproval("mcp__scuttle__scuttle_project_create", {
        source: { kind: "folder", path: "/home/ada/repo" },
      }),
    ).toMatchObject({
      title: "Approve Scuttle: Create Project",
      description: expect.stringContaining("/home/ada/repo"),
    });

    const { calls, deps } = recordingDeps();
    await expect(
      dispatchProjectMcpTool(
        "scuttle_project_create",
        { source: { kind: "folder", path: "/home/ada/repo" } },
        { ...session, delegationId: "delegation-1" },
        deps,
      ),
    ).rejects.toThrow(/delegated worker/i);
    expect(calls).toEqual([]);
  });
});

describe("scuttle_project_create argument validation and forwarding", () => {
  it("rejects ambiguous, malformed, and forbidden combinations before touching projects", async () => {
    const { calls, deps } = recordingDeps();
    const invalid: Array<Record<string, unknown>> = [
      {},
      { source: { kind: "other" } },
      { source: { kind: "folder" } },
      { source: { kind: "folder", path: "relative/folder" } },
      { source: { kind: "folder", path: "~/../escape" } },
      { source: { kind: "folder", path: "/home/ada/repo", repoUrl: "https://x/y" } },
      { source: { kind: "folder", path: "/home/ada/repo", createIfMissing: "yes" } },
      {
        source: {
          kind: "folder",
          path: "/home/ada/repo",
          createIfMissing: true,
          environmentId: "env-1",
        },
      },
      { source: { kind: "git", repoUrl: "   " } },
      { source: { kind: "git", repoUrl: "ada/repo", path: "/home/ada/repo" } },
      { source: { kind: "git", repoUrl: "--upload-pack=touch" } },
      { source: { kind: "folder", path: "/home/ada/repo" }, extra: true },
    ];

    for (const args of invalid) {
      await expect(
        dispatchProjectMcpTool("scuttle_project_create", args, session, deps),
      ).rejects.toThrow();
    }
    expect(calls).toEqual([]);
  });

  it("forwards folder creation and Git clone options without cloud sync", async () => {
    const { calls, deps } = recordingDeps();
    const folder = await dispatchProjectMcpTool(
      "scuttle_project_create",
      {
        source: {
          kind: "folder",
          path: "~/work/new-app",
          createIfMissing: true,
        },
      },
      session,
      deps,
    );
    expect(calls[0]).toEqual({
      kind: "folder",
      input: { path: "~/work/new-app", createIfMissing: true },
    });
    expect(folder).toMatchObject({
      source: "folder",
      projectId: "project-1",
      name: "new-app",
      path: "~/work/new-app",
      isGitRepo: false,
      defaultBranch: "main",
    });

    const git = await dispatchProjectMcpTool(
      "scuttle_project_create",
      {
        source: {
          kind: "git",
          repoUrl: "aidan-neel/scuttle",
          destinationDir: "~/code/scuttle",
        },
      },
      session,
      deps,
    );
    expect(calls[1]).toEqual({
      kind: "git",
      input: {
        repoUrl: "https://github.com/aidan-neel/scuttle.git",
        destinationDir: "~/code/scuttle",
        install: true,
        sync: false,
      },
    });
    expect(git).toMatchObject({
      source: "git",
      projectId: "project-1",
      name: "repo",
      isGitRepo: true,
      action: "cloned",
      repoUrl: "https://github.com/aidan-neel/scuttle.git",
      githubRepo: "ada/repo",
      synced: false,
    });

    const remote = await dispatchProjectMcpTool(
      "scuttle_project_create",
      { source: { kind: "folder", path: "/srv/repo", environmentId: "env-1" } },
      session,
      deps,
    );
    expect(calls[2]).toEqual({
      kind: "folder",
      input: { path: "/srv/repo", environmentId: "env-1" },
    });
    expect(remote).toMatchObject({
      source: "folder",
      projectId: "project-1",
      path: "/srv/repo",
      environment: { id: "env-1", name: "workstation" },
    });
  });
});

describe("scuttle_project_create registration through the MCP handler", () => {
  const app = useSharedApp("scuttle-project-mcp-", { inMemoryDb: true });

  const setup = async () => {
    const deps = await app.run(buildScuttleMcpDeps);
    const projects = await app.run(ProjectService.ProjectService);
    const scratch = await app.run(projects.ensureScratch({}));
    const registry = makeMcpSessionRegistry();
    const handler = createScuttleMcpHandler({ registry, deps });
    const token = registry.issueToken({ projectId: scratch.id, threadId: "scratch-thread" });
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const response = await handler(
        new Request("http://scuttle.local/mcp", {
          method: "POST",
          headers: { Authorization: token.authorizationHeader, "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        }),
      );
      return decodeToolResult(await response.json()).result;
    };
    return { projects, callTool };
  };

  it("lets a scratch session create a new folder project, retry safely, and detect a local checkout", async () => {
    const { projects, callTool } = await setup();
    const folder = NodePath.join(app.root(), "fresh-project", "app");
    const createArgs = {
      source: { kind: "folder", path: folder, createIfMissing: true },
    };

    const search = await callTool("scuttle_tool_search", {
      query: "select:scuttle_project_create",
    });
    expect(search.isError).toBe(false);
    expect(decodeToolSearch(search.structuredContent).tools.map((tool) => tool.name)).toEqual([
      "scuttle_project_create",
    ]);

    const first = await callTool("scuttle_tool_call", {
      name: "scuttle_project_create",
      arguments: createArgs,
    });
    expect(first.isError).toBe(false);
    expect(first.structuredContent).toMatchObject({
      source: "folder",
      name: "app",
      path: folder,
      isGitRepo: false,
      defaultBranch: "main",
    });
    expect(NodeFS.statSync(folder).isDirectory()).toBe(true);

    const retry = await callTool("scuttle_project_create", createArgs);
    expect(retry.isError).toBe(false);
    expect(retry.structuredContent?.projectId).toBe(first.structuredContent?.projectId);
    const matching = (await app.run(projects.list())).filter((project) => project.path === folder);
    expect(matching).toHaveLength(1);

    const repo = makeTempGitRepo(app.root(), "local-checkout");
    const checkout = await callTool("scuttle_project_create", {
      source: { kind: "folder", path: repo },
    });
    expect(checkout.isError).toBe(false);
    expect(checkout.structuredContent).toMatchObject({
      source: "folder",
      path: repo,
      name: "local-checkout",
      isGitRepo: true,
      defaultBranch: "main",
    });

    const missing = NodePath.join(app.root(), "missing-project");
    const failed = await callTool("scuttle_project_create", {
      source: { kind: "folder", path: missing },
    });
    expect(failed.isError).toBe(true);
    expect(JSON.stringify(failed.content)).toContain("Directory does not exist");
    expect((await app.run(projects.list())).some((project) => project.path === missing)).toBe(
      false,
    );
  });
});

describe("scuttle_project_create Git behavior without external network", () => {
  const dirs = useTempDirs();

  it("clones through a local bare server, links on retry, rejects occupied folders, and validates URLs", async () => {
    const home = NodeFS.realpathSync(dirs.make("scuttle-project-home-"));
    const data = dirs.make("scuttle-project-data-");
    const fake = makeFakeCloud();
    const served = serveBareRepo(dirs.make("scuttle-remote-"), "acme", "daylight");
    const destination = NodePath.join(home, "Projects", "daylight");
    const occupied = NodePath.join(home, "occupied");
    NodeFS.mkdirSync(occupied, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(occupied, "notes.txt"), "keep me\n");

    try {
      await runCloudApp({ dataDir: data, fake, cloudProjects: { homeDir: home } }, () =>
        Effect.gen(function* () {
          const deps = yield* buildScuttleMcpDeps;
          const projects = yield* ProjectService.ProjectService;
          const call = async (args: Record<string, unknown>) => {
            const result = await deps.dispatchExtension("scuttle_project_create", args, {
              projectId: "p-1",
              threadId: "t-1",
              createdAt: 0,
              lastSeenAt: 0,
            });
            if (!result.handled) throw new Error("Project extension was not wired.");
            return decodeRecord(result.result);
          };

          const taken = yield* Effect.promise(() =>
            call({
              source: { kind: "git", repoUrl: served.url, destinationDir: occupied },
            }).then(
              () => ({ ok: true as const }),
              (error: unknown) => ({ ok: false as const, message: String(error) }),
            ),
          );
          expect(taken).toMatchObject({ ok: false });
          expect(!taken.ok && taken.message).toContain("already holds other files");
          expect(NodeFS.readFileSync(NodePath.join(occupied, "notes.txt"), "utf8")).toBe(
            "keep me\n",
          );

          const cloned = yield* Effect.promise(() =>
            call({
              source: { kind: "git", repoUrl: served.url, destinationDir: destination },
            }),
          );
          expect(cloned).toMatchObject({
            source: "git",
            name: "daylight",
            path: destination,
            isGitRepo: true,
            action: "cloned",
            repoUrl: served.url,
            synced: false,
          });
          expect(NodeFS.readFileSync(NodePath.join(destination, "README.md"), "utf8")).toBe(
            "# daylight\n",
          );

          const retry = yield* Effect.promise(() =>
            call({
              source: { kind: "git", repoUrl: served.url, destinationDir: destination },
            }),
          );
          expect(retry).toMatchObject({
            projectId: cloned.projectId,
            path: destination,
            action: "linked",
            synced: false,
          });
          const all = yield* projects.list();
          expect(all.filter((project) => project.path === destination)).toHaveLength(1);

          const injected = NodePath.join(home, "injected");
          const rejected = yield* Effect.promise(() =>
            call({
              source: {
                kind: "git",
                repoUrl: "--upload-pack=touch",
                destinationDir: injected,
              },
            }).then(
              () => ({ ok: true as const }),
              (error: unknown) => ({ ok: false as const, message: String(error) }),
            ),
          );
          expect(rejected).toMatchObject({ ok: false });
          expect(!rejected.ok && rejected.message).toContain("start with");
          expect(NodeFS.existsSync(injected)).toBe(false);
        }),
      );
      expect(fake.calls).toEqual([]);
    } finally {
      served.stop();
    }
  });
});
