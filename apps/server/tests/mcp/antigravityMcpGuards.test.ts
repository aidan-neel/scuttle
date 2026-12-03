import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { makeAntigravityHarness, MODELS, TOS } from "../support/antigravityHarness.ts";

describe("Antigravity MCP guards", () => {
  let h: Awaited<ReturnType<typeof makeAntigravityHarness>>;
  beforeAll(async () => {
    h = await makeAntigravityHarness();
  });
  afterAll(async () => {
    await h.dispose();
  });

  const schedule = (extra: Record<string, unknown>) => ({
    name: "Nightly",
    prompt: "Check",
    cronExpression: "@daily",
    ...extra,
  });
  const userTask = (input: { threadId?: string; modelSelection?: ModelSelection }) =>
    h.run(
      h.schedules.create({
        projectId: h.project.id,
        name: "User task",
        prompt: "Check",
        cronExpression: "@daily",
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        ...(input.threadId ? { threadId: ThreadId.make(input.threadId) } : {}),
      }),
    );

  for (const [name, model] of [
    ["Claude", MODELS.claude],
    ["Codex", MODELS.codex],
    ["OpenCode", MODELS.opencode],
    ["Copilot", MODELS.copilot],
    ["an ACP Registry agent", MODELS.acp],
    ["an ACP-wrapped Antigravity", MODELS.acpWrappedAgy],
  ] as const) {
    describe(`called by ${name}`, () => {
      it("rejects scheduling onto an Antigravity model or thread", async () => {
        const caller = await h.thread(model);
        const target = await h.thread(MODELS.apiAgy);
        const before = (await h.run(h.schedules.list())).length;
        for (const extra of [
          { modelSelection: MODELS.apiAgy },
          { modelSelection: { ...MODELS.apiAgy, providerKind: "claude" } },
          { modelSelection: MODELS.acpWrappedAgy },
          { threadId: target.id },
          { threadId: target.id, modelSelection: model },
        ]) {
          await expect(
            h.callTool(caller.id, "scuttle_schedule_task", schedule(extra)),
          ).rejects.toThrow(TOS);
        }
        expect(await h.run(h.schedules.list())).toHaveLength(before);
      });

      it("rejects updating a task to or on Antigravity", async () => {
        const caller = await h.thread(model);
        const target = await h.thread(MODELS.apiAgy);
        const onClaude = await userTask({ modelSelection: MODELS.claude });
        const onAgy = await userTask({ modelSelection: MODELS.apiAgy });
        const onThread = await userTask({ threadId: target.id });
        const update = (taskId: string, args: Record<string, unknown>) =>
          h.callTool(caller.id, "scuttle_update_scheduled_task", { taskId, ...args });
        await expect(update(onClaude.id, { modelSelection: MODELS.apiAgy })).rejects.toThrow(TOS);
        await expect(update(onAgy.id, { prompt: "New" })).rejects.toThrow(TOS);
        await expect(update(onThread.id, { prompt: "New" })).rejects.toThrow(TOS);
        expect((await h.run(h.schedules.get(onAgy.id))).prompt).toBe("Check");
        expect(await update(onAgy.id, { modelSelection: MODELS.claude })).toMatchObject({
          modelSelection: { providerKind: "claude" },
        });
      });

      it("rejects running an Antigravity task now", async () => {
        const caller = await h.thread(model);
        const target = await h.thread(MODELS.apiAgy);
        for (const task of [
          await userTask({ modelSelection: MODELS.apiAgy }),
          await userTask({ threadId: target.id }),
        ]) {
          await expect(
            h.callTool(caller.id, "scuttle_run_scheduled_task_now", { taskId: task.id }),
          ).rejects.toThrow(TOS);
          expect(await h.run(h.schedules.listRuns(task.id))).toEqual([]);
        }
        expect(await h.turns(target.id)).toEqual([]);
      });

      it("rejects messaging or answering an Antigravity worker", async () => {
        const caller = await h.thread(model);
        const owner = await h.thread(MODELS.apiAgy);
        const worker = await h.delegate(owner.id, MODELS.apiAgy);
        await h.settled(worker.childThreadId);
        await expect(
          h.callTool(caller.id, "scuttle_task_message", {
            delegationId: worker.id,
            message: "More",
          }),
        ).rejects.toThrow(TOS);
        await expect(
          h.callTool(caller.id, "scuttle_task_answer", { delegationId: worker.id, answer: "Yes" }),
        ).rejects.toThrow(TOS);
        expect(await h.turns(worker.childThreadId)).toHaveLength(1);
      });

      it("rejects arming a PR watch on an Antigravity thread", async () => {
        const caller = await h.thread(model);
        const target = await h.thread(MODELS.apiAgy);
        await expect(
          h.callTool(caller.id, "scuttle_pr_watch", {
            threadId: target.id,
            url: "https://github.com/acme/widgets/pull/1",
          }),
        ).rejects.toThrow(TOS);
      });

      it("rejects moving an Antigravity thread to a worktree", async () => {
        const caller = await h.thread(model);
        const target = await h.thread(MODELS.apiAgy);
        await expect(
          h.callTool(caller.id, "scuttle_worktree_handoff", { threadId: target.id }),
        ).rejects.toThrow(TOS);
        expect((await h.run(h.threads.getDetail(target.id))).thread.runtime).toBe("local");
      });

      it("rejects scuttle_delegate_task and reports Antigravity as blocked", async () => {
        const caller = await h.thread(model);
        await expect(
          h.mcp.delegateTask(h.ctxOf(caller.id), {
            title: "Worker",
            brief: "Do",
            providerId: "antigravity-api",
            model: "gemini-4-carbon",
          }),
        ).rejects.toThrow(TOS);
        const { providers, unavailableProviders } = await h.mcp.getCapabilities(
          h.ctxOf(caller.id),
          {},
        );
        expect(JSON.stringify(providers)).not.toContain("antigravity");
        expect(unavailableProviders).toContainEqual(
          expect.objectContaining({
            id: "antigravity-api",
            delegationBlockedReason: expect.stringContaining(TOS),
          }),
        );
        const listed = await h.mcp.getCapabilities(h.ctxOf(caller.id), {
          includeUnavailable: true,
        });
        expect(listed.providers).toContainEqual(
          expect.objectContaining({
            id: "antigravity-api",
            delegatable: false,
            delegationBlockedReason: expect.stringContaining(TOS),
          }),
        );
      }, 30_000);
    });
  }

  it("lets an Antigravity caller schedule, run, and message its own stack", async () => {
    const caller = await h.thread(MODELS.apiAgy);
    const created = await h.callTool(
      caller.id,
      "scuttle_schedule_task",
      schedule({ modelSelection: MODELS.apiAgy }),
    );
    const taskId = String(Reflect.get(Object(created), "id"));
    expect(await h.callTool(caller.id, "scuttle_run_scheduled_task_now", { taskId })).toMatchObject(
      { status: "completed" },
    );
    const worker = await h.delegate(caller.id, MODELS.apiAgy);
    await h.settled(worker.childThreadId);
    await h.callTool(caller.id, "scuttle_task_message", {
      delegationId: worker.id,
      message: "More",
    });
    await h.settled(worker.childThreadId);
    expect(await h.turns(worker.childThreadId)).toHaveLength(2);
  });

  it("trusts the session's running provider over a pending model switch on the thread", async () => {
    const caller = await h.thread(MODELS.apiAgy);
    const outcome = h.mcp.dispatchExtension(
      "scuttle_schedule_task",
      schedule({ modelSelection: MODELS.apiAgy }),
      { ...h.ctxOf(caller.id), providerId: "claude" },
    );
    await expect(outcome).rejects.toThrow(TOS);
  });

  it("rejects a caller whose provider cannot be determined", async () => {
    await expect(
      h.callTool("no-such-thread", "scuttle_schedule_task", {
        ...schedule({ modelSelection: MODELS.apiAgy }),
      }),
    ).rejects.toThrow("an unidentified caller");
    const owner = await h.thread(MODELS.apiAgy);
    const worker = await h.delegate(owner.id, MODELS.apiAgy);
    await h.settled(worker.childThreadId);
    for (const [tool, extra] of [
      ["scuttle_task_message", { message: "More" }],
      ["scuttle_task_answer", { answer: "Yes" }],
    ] as const) {
      await expect(
        h.callTool("no-such-thread", tool, { delegationId: worker.id, ...extra }),
      ).rejects.toThrow("an unidentified caller");
    }
    const agent = (await h.run(h.agents.list()))[0]!;
    h.switchThread(agent.primaryThreadId, MODELS.apiAgy);
    await expect(
      h.mcp.delegateTask(h.ctxOf("no-such-thread", { agentId: agent.id }), {
        title: "Worker",
        brief: "Do",
        providerId: "antigravity-api",
        model: "gemini-4-carbon",
      }),
    ).rejects.toThrow("an unidentified caller");
  });
});
