import { expect, it } from "bun:test";
import * as FS from "node:fs";
import * as Path from "node:path";
import { SelfDevApplyResult } from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { formatSelfDevTurnInstruction } from "../../src/services/agent/selfDevContext.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { fixtureBuilder, openSelfDev, tempRoot } from "../support/selfDevHarness.ts";
import { gitSync } from "../support/gitRepo.ts";

it("discovers deferred tools, checks eligibility, and binds apply and revert to the caller", async () => {
  const root = tempRoot();
  const app = await openSelfDev(root, {
    builder: {
      ...fixtureBuilder,
      buildStagedServer: async () => {
        throw new Error("bundle syntax error");
      },
    },
  });
  const { project, run, service } = app;
  try {
    const deps = await run(buildScuttleMcpDeps);
    const agents = await run(AgentService);
    const agent = (await run(agents.list())).find((a) => a.projectId === project.id)!;
    const session = {
      projectId: project.id,
      threadId: agent.primaryThreadId,
      createdAt: 0,
      lastSeenAt: 0,
    };
    const call = (name: string, args: Record<string, unknown> = {}) =>
      executeMcpTool("scuttle_self_dev_" + name, args, session, deps);
    expect(
      await executeMcpTool(
        "scuttle_tool_search",
        { query: "select:scuttle_self_dev_apply" },
        session,
        deps,
      ),
    ).toMatchObject({ total: 1 });
    for (const name of ["apply", "status", "revert"]) await expect(call(name)).rejects.toThrow();

    await app.enable();
    const { db } = await run(SqliteDatabase);
    const setCheckout = db.query("UPDATE threads SET cwd=? WHERE id=?");
    setCheckout.run(root, session.threadId);
    expect(await call("status")).toMatchObject({ eligible: false });
    await expect(call("apply")).rejects.toThrow("trusted Scuttle checkout");
    const worktree = Path.join(root, "feature");
    gitSync(project.path, "worktree", "add", "-qb", "feature", worktree);
    setCheckout.run(worktree, session.threadId);
    expect(await call("status")).toMatchObject({ eligible: true });
    await expect(call("apply", { threadId: "someone-else", cwd: root })).rejects.toThrow();
    await expect(call("apply", { scope: "server" })).rejects.toThrow("bundle syntax error");
    const result = Schema.decodeUnknownSync(SelfDevApplyResult)(
      await call("apply", { scope: "web" }),
    );
    expect(result.status.activeBuild).toMatchObject({
      threadId: session.threadId,
      sourcePath: worktree,
    });
    const stranger = { ...session, threadId: ThreadId.make("missing") };
    await expect(executeMcpTool("scuttle_self_dev_revert", {}, stranger, deps)).rejects.toThrow();
    expect(await call("revert")).toMatchObject({ activeBuild: null, state: "idle" });
    expect((await run(service.getStatus())).settings.enabled).toBe(true);
  } finally {
    await app.runtime.dispose();
    FS.rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it("injects live apply instructions on fresh and resumed local turns only when opted in", async () => {
  const root = tempRoot();
  const app = await openSelfDev(root);
  const { project, run, service } = app;
  try {
    const { db } = await run(SqliteDatabase);
    const agents = await run(AgentService);
    const agent = (await run(agents.list())).find((a) => a.projectId === project.id)!;
    const thread = readThreadById(db, agent.primaryThreadId)!;
    expect(formatSelfDevTurnInstruction(db, thread)).toBeNull();
    await app.enable();
    const instruction = service.describeThreadSelfDevContext(thread);
    expect(instruction).toContain("scuttle_self_dev_apply");
    const wrapped = wrapPromptForThread({
      db,
      thread: { ...thread, providerSessionId: "resuming" },
      apiBaseUrl: "http://localhost",
      userPrompt: "Edit the UI",
    });
    expect(wrapped.prompt).toContain(instruction!);
    expect(wrapped.freshSessionPrompt).toContain(instruction!);
    expect(formatSelfDevTurnInstruction(db, { projectId: ProjectId.make("other") })).toBeNull();
    expect(formatSelfDevTurnInstruction(db, { ...thread, remoteThreadId: thread.id })).toBeNull();
    await run(service.updateSettings({ autoApplyAgentChanges: false }));
    expect(formatSelfDevTurnInstruction(db, thread)).toBeNull();
  } finally {
    await app.runtime.dispose();
    FS.rmSync(root, { recursive: true, force: true });
  }
}, 30000);
