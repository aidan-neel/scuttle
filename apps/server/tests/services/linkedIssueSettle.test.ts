import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as AgentService from "../../src/services/AgentService.ts";
import { MAX_RESTART_RESUMES } from "../../src/services/agent/agentMaintenanceStore.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

describe("an issue shared by several workers", () => {
  let crew: CrewHarness;
  let issueId: string;

  beforeEach(async () => {
    crew = await makeCrewHarness();
    issueId = (await crew.createIssue()).id;
  });
  afterEach(() => crew.dispose());

  const start = async (...titles: ReadonlyArray<string>) => {
    const started = [];
    for (const title of titles) started.push(await crew.delegate(title, issueId));
    return started;
  };

  it("moves to in_review only when the last worker completes", async () => {
    await start("A", "B", "C");
    expect(crew.issueState(issueId)).toBe("in_progress");
    crew.finish("B");
    await until(() => crew.active() === 2);
    expect(crew.issueState(issueId)).toBe("in_progress");
    crew.finish("A");
    await until(() => crew.active() === 1);
    expect(crew.issueState(issueId)).toBe("in_progress");
    crew.finish("C");
    await until(() => crew.active() === 0);
    expect(crew.issueState(issueId)).toBe("in_review");
  });

  it("waits for a worker that is blocked on a question", async () => {
    const [, blocked] = await start("A", "B");
    crew.db
      .query("UPDATE agent_delegations SET status = 'waiting_parent' WHERE id = ?")
      .run(blocked!.id);
    crew.finish("A");
    await until(() => crew.active() === 1);
    expect(crew.issueState(issueId)).toBe("in_progress");
  });

  it("moves once the last worker fails, when another one completed", async () => {
    await start("A", "B");
    crew.finish("A");
    await until(() => crew.active() === 1);
    crew.fail("B");
    await until(() => crew.active() === 0);
    expect(crew.issueState(issueId)).toBe("in_review");
  });

  it("moves once the last worker is canceled, when another one completed", async () => {
    const [, second] = await start("A", "B");
    crew.finish("A");
    await until(() => crew.active() === 1);
    await crew.run(crew.agents.cancelDelegationById(second!.id));
    expect(crew.issueState(issueId)).toBe("in_review");
  });

  it("moves once the last worker's thread is deleted, when another one completed", async () => {
    const [, second] = await start("A", "B");
    crew.finish("A");
    await until(() => crew.active() === 1);
    await crew.run(crew.threads.remove(second!.childThreadId));
    await until(() => crew.active() === 0);
    expect(crew.issueState(issueId)).toBe("in_review");
  });

  const restartWith = async (cutShort: string, priorRestarts: number) => {
    crew.db.query("UPDATE agent_issues SET state = 'in_progress' WHERE id = ?").run(issueId);
    crew.db
      .query("UPDATE agent_delegations SET status = 'running', completed_at = NULL WHERE id = ?")
      .run(cutShort);
    const childThreadId = crew.workers().find((worker) => worker.id === cutShort)!.childThreadId;
    for (let restart = 1; restart <= priorRestarts; restart += 1)
      crew.db
        .query(
          `INSERT INTO turns (id, thread_id, seq, origin, session_epoch, user_message, assistant_message, thinking_text, status, started_at, cost_usd, model_selection_json, error)
           SELECT ?1, thread_id, seq + ?2, origin, session_epoch, user_message, '', '', 'interrupted', started_at, 0, model_selection_json, 'Server restarted while running'
           FROM turns WHERE thread_id = ?3 ORDER BY seq DESC LIMIT 1`,
        )
        .run(`restart-${restart}`, restart, childThreadId);
    await crew.run(
      Effect.scoped(
        AgentService.makeAgentService({
          runner: () => Effect.die("unused"),
          fetch: () => Promise.reject(new Error("unused")),
          enableCheckInScheduler: false,
        }),
      ),
    );
  };

  it("stays in progress at startup while a restart queued the last worker to resume", async () => {
    const [, second] = await start("A", "B");
    crew.finish("A");
    await until(() => crew.active() === 1);
    crew.finish("B");
    await until(() => crew.active() === 0);
    await restartWith(second!.id, 1);
    expect(crew.workers().find((worker) => worker.id === second!.id)?.status).toBe("queued");
    expect(crew.issueState(issueId)).toBe("in_progress");
  });

  it("moves to in_review at startup when the last worker completed its turn before the restart", async () => {
    const [, second] = await start("A", "B");
    crew.finish("A");
    await until(() => crew.active() === 1);
    crew.finish("B");
    await until(() => crew.active() === 0);
    await restartWith(second!.id, 0);
    expect(crew.workers().find((worker) => worker.id === second!.id)?.status).toBe("completed");
    expect(crew.issueState(issueId)).toBe("in_review");
  });

  it("moves at startup when restarts cut the last worker short too often to resume", async () => {
    const [, second] = await start("A", "B");
    crew.finish("A");
    await until(() => crew.active() === 1);
    crew.finish("B");
    await until(() => crew.active() === 0);
    await restartWith(second!.id, MAX_RESTART_RESUMES + 1);
    expect(crew.workers().find((worker) => worker.id === second!.id)?.status).toBe("canceled");
    expect(crew.issueState(issueId)).toBe("in_review");
  });

  it("returns to todo when no worker completed and one failed", async () => {
    const [first] = await start("A", "B");
    await crew.run(crew.agents.cancelDelegationById(first!.id));
    crew.fail("B");
    await until(() => crew.active() === 0);
    expect(crew.issueState(issueId)).toBe("todo");
  });

  it("returns to todo when every worker was canceled", async () => {
    const [first, second] = await start("A", "B");
    await crew.run(crew.agents.cancelDelegationById(first!.id));
    expect(crew.issueState(issueId)).toBe("in_progress");
    await crew.run(crew.agents.cancelDelegationById(second!.id));
    expect(crew.issueState(issueId)).toBe("todo");
  });

  it("does not count a worker that completed before the failed one began", async () => {
    await start("A");
    crew.finish("A");
    await until(() => crew.active() === 0);
    await crew.run(
      crew.agents.updateIssue(crew.agent.id, crew.workers()[0]!.issueId!, { state: "in_progress" }),
    );
    await Bun.sleep(5);
    await start("B");
    crew.fail("B");
    await until(() => crew.active() === 0);
    expect(crew.issueState(issueId)).toBe("todo");
  });

  it("ignores active workers on other issues", async () => {
    const other = await crew.createIssue();
    await start("A");
    await crew.delegate("Elsewhere", other.id);
    crew.finish("A");
    await until(() => crew.active() === 1);
    expect(crew.issueState(issueId)).toBe("in_review");
    expect(crew.issueState(other.id)).toBe("in_progress");
  });
});
