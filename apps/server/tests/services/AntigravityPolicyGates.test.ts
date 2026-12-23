import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { checkAntigravityOrchestrationPolicy } from "../../src/providers/antigravityPolicy.ts";
import { makeAntigravityHarness, MODELS } from "../support/antigravityHarness.ts";
import { ghCheck, makeGhPr, PR_URL } from "../support/prWatchHarness.ts";

describe("oauth-personal Antigravity automation", () => {
  let h: Awaited<ReturnType<typeof makeAntigravityHarness>>;
  beforeAll(async () => {
    h = await makeAntigravityHarness((argv) =>
      argv[1] === "pr"
        ? makeGhPr({ statusCheckRollup: [ghCheck("test", "COMPLETED", "FAILURE", "555")] })
        : "[]",
    );
  });
  afterAll(async () => {
    await h.dispose();
  });

  const primaryBot = async (modelSelection = MODELS.consumerAgy) => {
    const agent = (await h.run(h.agents.list())).find((a) => a.projectId === h.project.id)!;
    const updated = await h.run(h.agents.update(agent.id, { modelSelection, modelStack: {} }));
    h.switchThread(updated.primaryThreadId, modelSelection);
    return updated;
  };

  for (const origin of ["system", "bounce"] as const) {
    it(`runs a follow-up turn with ${origin} origin`, async () => {
      const thread = await h.thread(MODELS.consumerAgy);
      await h.run(h.threads.dispatchTurn(thread.id, { prompt: "Go on" }, { origin }));
      await h.settled(thread.id);
      expect((await h.turns(thread.id)).map((turn) => turn.status)).toEqual(["completed"]);
    });
  }

  it("creates and runs a scheduled task", async () => {
    const thread = await h.thread(MODELS.consumerAgy);
    const task = await h.run(
      h.schedules.create({
        projectId: h.project.id,
        threadId: thread.id,
        name: "Nightly",
        prompt: "check repo",
        cronExpression: "0 9 * * *",
        modelSelection: MODELS.consumerAgy,
      }),
    );
    const run = await h.run(h.schedules.runNow(task.id));
    expect(run.error).toBeUndefined();
    await h.settled(thread.id);
    expect(await h.turns(thread.id)).toHaveLength(1);
  });

  it("watches a pull request and wakes the thread when a check fails", async () => {
    const thread = await h.thread(MODELS.consumerAgy);
    const watch = await h.run(h.prWatch.watch({ threadId: thread.id, url: PR_URL }));
    const polled = await h.run(h.prWatch.pollOne(watch.id));
    expect(polled.lastError).toBeUndefined();
    await h.settled(thread.id);
    expect((await h.turns(thread.id))[0]?.userMessage).toContain("Failing checks: test");
  });

  it("prompts a bot on check-in", async () => {
    const agent = await primaryBot();
    const before = (await h.turns(agent.primaryThreadId)).length;
    await h.run(h.agents.runCheckIn(agent.id, { promptAgent: true }));
    await h.settled(agent.primaryThreadId);
    expect(await h.turns(agent.primaryThreadId)).toHaveLength(before + 1);
  });

  it("saves memories on Antigravity before a bot's session rolls over", async () => {
    const agent = await primaryBot();
    await h.run(h.threads.sendTurn(agent.primaryThreadId, { prompt: "Remember this" }));
    await h.settled(agent.primaryThreadId);
    h.db
      .query("UPDATE threads SET provider_session_id = 'agy-session' WHERE id = ?")
      .run(agent.primaryThreadId);
    const before = h.ran.length;
    await h.run(h.threads.compact(agent.primaryThreadId));
    expect(h.ran.slice(before)).toContain("antigravity");
  });

  it("does not hand a Claude thread's summary to Antigravity", async () => {
    const agent = await primaryBot(MODELS.claude);
    await h.run(
      h.agents.update(agent.id, {
        modelStack: { nano: MODELS.consumerAgy, small: MODELS.consumerAgy },
      }),
    );
    await h.run(h.threads.sendTurn(agent.primaryThreadId, { prompt: "Work" }));
    await h.settled(agent.primaryThreadId);
    const before = h.ran.length;
    await h.run(h.threads.compact(agent.primaryThreadId));
    expect(h.ran.slice(before)).not.toContain("antigravity");
  });

  it("still blocks Claude, Codex and OpenCode from controlling Antigravity", () => {
    for (const callerProviderKind of ["claude", "codex", "opencode"] as const) {
      expect(
        checkAntigravityOrchestrationPolicy({
          callerProviderKind,
          targetProviderKind: "antigravity",
          actionLabel: "messaging a thread",
        }),
      ).toContain("Antigravity Terms of Service");
    }
  });
});
