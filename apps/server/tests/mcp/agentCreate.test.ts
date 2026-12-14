import { describe, expect, it } from "bun:test";
import { AgentId } from "@scuttle/shared/ids";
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
import { useSharedApp } from "../support/sharedApp.ts";

const profile = {
  name: "Release editor",
  purpose: "Draft release notes for maintainers.",
  instructionsMd: "Group merged changes by user impact. Cite each PR. Never publish.",
};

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
          structuredContent: Schema.Struct({ agentId: AgentId, link: Schema.String }),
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

    const { db } = await app.run(SqliteDatabase);
    const { prompt } = wrapPromptForThread({
      db,
      thread: detail.primaryThread.thread,
      apiBaseUrl: "http://scuttle.local",
      userPrompt: "Draft notes",
    });
    expect(prompt).toContain(profile.instructionsMd);
    expect(prompt).toContain("scuttle_agent_create");
    expect(prompt).toContain("Scuttleheads, also known as Scuttles or Heads");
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
});
