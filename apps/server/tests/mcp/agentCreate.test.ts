import { describe, expect, it } from "bun:test";
import { SCRATCH_PROJECT_NAME } from "@scuttle/contracts";
import { AgentId, ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  makeMcpSessionRegistry,
  type McpSessionContext,
} from "../../src/mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { useSharedApp } from "../support/sharedApp.ts";

const profile = {
  name: "Release editor",
  purpose: "Draft release notes for maintainers.",
  instructionsMd: "Group merged changes by user impact. Cite each PR. Never publish.",
};

const decodeCreated = Schema.decodeUnknownSync(
  Schema.Struct({
    agentId: AgentId,
    name: Schema.String,
    projectId: ProjectId,
    projectName: Schema.String,
    environment: Schema.optionalKey(Schema.Struct({ id: Schema.String, name: Schema.String })),
    link: Schema.String,
  }),
);

describe("scuttle_agent_create", () => {
  const app = useSharedApp("scuttle-author-", { inMemoryDb: true });

  const setup = async () => {
    const { project, agent } = await app.run(app.newProjectAgent("editor"));
    const deps = await app.run(buildScuttleMcpDeps);
    const session = {
      projectId: project.id,
      threadId: agent.primaryThreadId,
      agentId: agent.id,
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
    };

    return { agent, deps, session };
  };

  it("saves an idle agent and includes its instructions and authoring guidance on first use", async () => {
    const { agent, deps, session } = await setup();
    const registry = makeMcpSessionRegistry();
    const handler = createScuttleMcpHandler({ registry, deps });
    const token = registry.issueToken(session);
    const response = await handler(
      new Request("http://scuttle.local/mcp", {
        method: "POST",
        headers: { authorization: token.authorizationHeader, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "scuttle_tool_call",
            arguments: { name: "scuttle_agent_create", arguments: profile },
          },
        }),
      }),
    );
    const { result } = Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({
          isError: Schema.Literal(false),
          structuredContent: Schema.Struct({
            agentId: AgentId,
            projectId: ProjectId,
            projectName: Schema.String,
            link: Schema.String,
          }),
        }),
      }),
    )(await response.json());

    const agents = await app.run(AgentService);
    const detail = await app.run(agents.getDetail(result.structuredContent.agentId));
    expect(detail.agent).toMatchObject({
      ...profile,
      projectId: agent.projectId,
      modelSelection: agent.modelSelection,
    });
    expect(detail.agent.id).not.toBe(agent.id);
    expect(detail.primaryThread.turns).toHaveLength(0);
    expect(result.structuredContent.link).toBe(
      `[Release editor](scuttle-thread://${detail.agent.primaryThreadId})`,
    );
    expect(result.structuredContent).toMatchObject({
      projectId: agent.projectId,
      projectName: expect.any(String),
    });

    const { db } = await app.run(SqliteDatabase);
    const { prompt } = wrapPromptForThread({
      db,
      thread: detail.primaryThread.thread,
      apiBaseUrl: "http://scuttle.local",
      userPrompt: "Draft notes",
    });
    expect(prompt).toContain(profile.instructionsMd);
    expect(prompt).toContain("scuttle_agent_create");
    expect(prompt).toContain("explicitly asks for a persistent agent");
  });

  it("rejects invalid profiles, out-of-scope sessions and duplicate names without adding agents", async () => {
    const { deps, session } = await setup();
    const create = (args: Record<string, unknown>, ctx: McpSessionContext = session) =>
      deps.dispatchExtension("scuttle_agent_create", args, ctx);

    for (const invalid of [
      { name: "  " },
      { instructionsMd: "x".repeat(6001) },
      { purpose: "" },
      { path: "/other" },
    ]) {
      await expect(create({ ...profile, ...invalid })).rejects.toThrow();
    }

    await expect(create(profile, { ...session, threadId: "worker" })).rejects.toThrow(/primary/);
    await expect(create(profile, { ...session, delegationId: "worker" })).rejects.toThrow(
      /primary/,
    );
    await expect(create(profile, { ...session, projectId: "elsewhere" })).rejects.toThrow(
      /primary/,
    );
    await expect(
      create({
        ...profile,
        modelSelection: { providerKind: "codex", providerId: "missing", model: "missing" },
      }),
    ).rejects.toThrow(/scuttle_capabilities/);

    await create(profile);
    await expect(create({ ...profile, name: " release EDITOR " })).rejects.toThrow(/already/);

    const agents = await app.run(AgentService);
    const all = await app.run(agents.list());
    expect(all.filter((a) => a.projectId === session.projectId)).toHaveLength(2);
  });

  it("targets another project, scratch workspace, or explicit environment and rejects conflicts", async () => {
    const { agent, deps, session } = await setup();
    const create = async (args: Record<string, unknown>) => {
      const dispatched = await deps.dispatchExtension("scuttle_agent_create", args, session);
      if (!dispatched.handled) throw new Error("Agent create extension was not wired.");
      return decodeCreated(dispatched.result);
    };
    const otherPath = makeTempGitRepo(app.root(), "other-project");
    const other = await app.run(
      Effect.flatMap(ProjectService.ProjectService, (projects) =>
        projects.create({ path: otherPath, name: "other-project" }),
      ),
    );

    const inOther = await create({ ...profile, name: "Other agent", projectId: other.id });
    expect(inOther).toMatchObject({
      name: "Other agent",
      projectId: other.id,
      projectName: other.name,
    });
    expect(inOther.environment).toBeUndefined();
    const agents = await app.run(AgentService);
    const otherDetail = await app.run(agents.getDetail(inOther.agentId));
    expect(otherDetail.agent.projectId).toBe(other.id);
    expect(otherDetail.primaryThread.thread.projectId).toBe(other.id);

    await create({ ...profile, name: "Shared agent" });
    await create({ ...profile, name: "Shared agent", projectId: other.id });
    await expect(create({ ...profile, name: "Shared agent" })).rejects.toThrow(/already exists/);

    const scratch = await create({ ...profile, name: "Scratch agent", scratch: true });
    const projects = await app.run(ProjectService.ProjectService);
    const scratchProject = (await app.run(projects.list())).find(
      (candidate) => candidate.id === scratch.projectId,
    );
    expect(scratchProject).toMatchObject({ isScratch: true, name: SCRATCH_PROJECT_NAME });
    expect(scratch.projectName).toBe(SCRATCH_PROJECT_NAME);

    const localPinned = await create({
      ...profile,
      name: "Local pinned agent",
      projectId: other.id,
      environmentId: null,
    });
    expect(localPinned.projectId).toBe(other.id);
    expect(localPinned.environment).toBeUndefined();

    await expect(
      create({ ...profile, name: "Conflicted", projectId: other.id, scratch: true }),
    ).rejects.toThrow(/projectId.*scratch|not both/);

    const failure = await create({
      ...profile,
      name: "Missing project agent",
      projectId: ProjectId.make("missing-project"),
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    const message = failure instanceof Error ? failure.message : "";
    expect(message).toContain('Project "missing-project" was not found.');
    expect(message).toContain(agent.projectName);
    expect(message).toContain(agent.projectId);
    expect(message).toContain(other.name);
    expect(message).toContain(other.id);
    expect(message).toContain("scuttle_project_list");
  });
});
