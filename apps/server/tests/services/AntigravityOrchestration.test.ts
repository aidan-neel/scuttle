import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import { makeAntigravityHarness, MODELS, TOS } from "../support/antigravityHarness.ts";

describe("Antigravity delegation policy", () => {
  let h: Awaited<ReturnType<typeof makeAntigravityHarness>>;
  beforeAll(async () => {
    h = await makeAntigravityHarness();
  });
  afterAll(async () => {
    await h.dispose();
  });

  const callers = [
    ["Claude", MODELS.claude],
    ["Codex", MODELS.codex],
    ["OpenCode", MODELS.opencode],
    ["GitHub Copilot", MODELS.copilot],
    ["OpenCode", MODELS.acpWrappedAgy],
  ] as const;
  const targets = [
    ["oauth-personal", MODELS.consumerAgy],
    ["oauth-business", MODELS.businessAgy],
    ["agent-platform", MODELS.vertexAgy],
    ["gemini-api-key", MODELS.apiAgy],
    ["ACP-wrapped", MODELS.acpWrappedAgy],
  ] as const;
  for (const [name, parentModel] of callers) {
    for (const [auth, target] of targets) {
      it(`rejects ${name} (${parentModel.providerId}) delegating to ${auth} Antigravity before a child thread exists`, async () => {
        const parent = await h.thread(parentModel);
        const before = (await h.run(h.threads.list())).length;
        await expect(h.delegate(parent.id, target)).rejects.toThrow(TOS);
        await expect(h.delegate(parent.id, target)).rejects.toThrow(`from ${name}`);
        expect(await h.run(h.threads.list())).toHaveLength(before);
        expect(h.delegationsOf(parent.id)).toEqual([]);
      });
    }
  }

  it("lets Antigravity delegate to Claude and to API-key Antigravity", async () => {
    const parent = await h.thread(MODELS.apiAgy);
    const claude = await h.delegate(parent.id, MODELS.claude);
    expect(claude.modelSelection.providerKind).toBe("claude");
    const own = await h.delegate(parent.id, MODELS.apiAgy);
    expect(own.modelSelection.providerKind).toBe("antigravity");
    await h.settled(claude.childThreadId);
    await h.settled(own.childThreadId);
    expect(h.ran).toEqual(expect.arrayContaining(["claude", "antigravity"]));
  });

  it("lets oauth-personal Antigravity delegate to oauth-personal Antigravity", async () => {
    const parent = await h.thread(MODELS.consumerAgy);
    const worker = await h.delegate(parent.id, MODELS.consumerAgy);
    expect(worker.modelSelection.providerId).toBe(MODELS.consumerAgy.providerId);
    await h.settled(worker.childThreadId);
  });

  it("checks the stored provider instead of a mislabeled providerKind", async () => {
    const parent = await h.thread(MODELS.claude);
    await expect(
      h.delegate(parent.id, { ...MODELS.apiAgy, providerKind: "claude" }),
    ).rejects.toThrow(TOS);
    const fakeCaller = await h.thread({ ...MODELS.claude, providerKind: "antigravity" });
    await expect(h.delegate(fakeCaller.id, MODELS.apiAgy)).rejects.toThrow(TOS);
  });

  it("uses the thread's current model when its agent still says Antigravity", async () => {
    const agent = (await h.run(h.agents.list())).find((a) => a.projectId === h.project.id)!;
    await h.run(h.agents.update(agent.id, { modelSelection: MODELS.apiAgy, modelStack: {} }));
    h.switchThread(agent.primaryThreadId, MODELS.claude);
    const task = {
      role: "medium",
      kind: "task",
      title: "W",
      brief: "Do",
      runtime: "local",
    } as const;
    await expect(
      h.run(h.agents.delegateTask(agent.id, { ...task, modelSelection: MODELS.apiAgy })),
    ).rejects.toThrow(TOS);
    const fallback = await h.run(h.agents.delegateTask(agent.id, task));
    expect(fallback.modelSelection.providerKind).toBe("claude");
    await h.settled(fallback.childThreadId);
  });

  it("stops a Claude worker from spawning Antigravity through its Antigravity agent", async () => {
    const agent = (await h.run(h.agents.list())).find((a) => a.projectId === h.project.id)!;
    await h.run(h.agents.update(agent.id, { modelSelection: MODELS.apiAgy, modelStack: {} }));
    h.switchThread(agent.primaryThreadId, MODELS.apiAgy);
    const worker = await h.run(
      h.agents.delegateTask(agent.id, {
        role: "medium",
        kind: "task",
        title: "Claude worker",
        brief: "Do",
        runtime: "local",
        modelSelection: MODELS.claude,
      }),
    );
    await h.settled(worker.childThreadId);
    const asAgent = h.ctxOf(worker.childThreadId, { agentId: agent.id });
    const input = { title: "Nested", brief: "Do", runtime: "local" } as const;
    await expect(
      h.mcp.delegateTask(asAgent, {
        ...input,
        providerId: "antigravity-api",
        model: "gemini-4-carbon",
      }),
    ).rejects.toThrow(TOS);
    const fallback = await h.mcp.delegateTask(asAgent, input);
    expect(fallback.providerId).not.toContain("antigravity");
    await h.settled(ThreadId.make(fallback.childThreadId));
  }, 30_000);

  it("blocks follow-ups and worker questions once the parent leaves Antigravity", async () => {
    const parent = await h.thread(MODELS.apiAgy);
    const worker = await h.delegate(parent.id, MODELS.apiAgy);
    await h.settled(worker.childThreadId);
    h.switchThread(parent.id, MODELS.claude);
    await expect(h.run(h.agents.messageDelegation(worker.id, "More"))).rejects.toThrow(TOS);
    await expect(
      h.run(h.agents.askParentByDelegation(worker.id, { question: "Which one?" })),
    ).rejects.toThrow(TOS);
    expect(await h.turns(worker.childThreadId)).toHaveLength(1);
    h.switchThread(parent.id, MODELS.apiAgy);
    await h.run(h.agents.messageDelegation(AgentDelegationId.make(worker.id), "More"));
    await h.settled(worker.childThreadId);
  });
});
