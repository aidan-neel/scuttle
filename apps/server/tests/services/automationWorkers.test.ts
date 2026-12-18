import { expect, it } from "bun:test";
import { ScheduledTaskService } from "../../src/services/ScheduledTaskService.ts";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { makeCrewHarness, until } from "../support/crewHarness.ts";

it("enforces the worker limit and records verified PRs after a wakeup without granting merge access", async () => {
  const h = await makeCrewHarness();
  const release = h.holdTurns();
  let wake = () => {};
  try {
    const service = await h.run(ScheduledTaskService);
    const issue = await h.createIssue();
    const task = await h.run(
      service.create({
        name: "Issue triage",
        prompt: "Triage",
        threadId: h.agent.primaryThreadId,
        projectId: h.project.id,
        automation: {
          agentId: h.agent.id,
          scuttle: { states: [issue.state], labels: [] },
          github: null,
          action: "fix",
          workerModel: h.agent.modelSelection,
          maxWorkers: 1,
          verification: ["tests"],
          start: 8,
          end: 21,
          cadence: { kind: "interval", hours: 6 },
        },
      }),
    );
    const run = await h.run(service.runNow(task.id));
    expect(run.status).toBe("running");
    await until(() => h.prompts.some((p) => p.includes(run.id)));
    const worker = await h.delegate("Fix", issue.id);
    await h.started("Fix");
    expect(worker.brief).toContain("Do not merge the PR");
    expect(worker.modelSelection.model).toBe(h.agent.modelSelection.model);
    await expect(h.delegate("Another", issue.id)).rejects.toThrow(/limit/);
    await expect(
      executeMcpTool(
        "scuttle_pr_merge",
        {},
        { ...h.captain, threadId: worker.childThreadId },
        h.mcp,
      ),
    ).rejects.toThrow(/cannot merge/);
    release();
    await until(async () => (await h.turns()).at(-1)?.status === "completed");
    expect((await h.run(service.listRuns(task.id)))[0]?.status).toBe("running");
    wake = h.holdTurns();
    h.finish("Fix");
    await until(async () => (await h.wakeups()).length > 0);
    const report = (evidence: readonly { check: string; summary: string }[]) =>
      executeMcpTool(
        "scuttle_automation_report",
        {
          runId: run.id,
          issueId: issue.id,
          outcome: {
            kind: "fixed",
            reason: "Repaired",
            pr: "https://github.com/example/project/pull/123",
            ci: "passed",
            worker: worker.childThreadId,
            evidence,
          },
        },
        h.captain,
        h.mcp,
      );
    await expect(report([])).rejects.toThrow(/verification/);
    await report([{ check: "tests", summary: "3 tests passed" }]);
    wake();
    await until(async () => (await h.run(service.listRuns(task.id)))[0]?.status === "completed");
    expect((await h.run(service.listRuns(task.id)))[0]?.triage?.issues[0]?.outcome?.kind).toBe(
      "fixed",
    );
  } finally {
    release();
    wake();
    await h.dispose();
  }
}, 20000);
