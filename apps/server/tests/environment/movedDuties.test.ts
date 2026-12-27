import { describe, expect, test } from "bun:test";
import { Agent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { runDueCheckIns } from "../../src/services/agent/agentCheckInScheduler.ts";
import { listAgents } from "../../src/services/agent/agentStore.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { waitUntil } from "../support/wait.ts";
import { type Machine } from "./movedLeadHarness.ts";
import { movedDutiesHarness, taskRow, unavailable } from "./movedDutiesHarness.ts";
import { bId } from "./twoServerHarness.ts";

const STANDUP = "Write the standup";
const PASSED = "PR watch is now settled.";

const decodeWebhook = Schema.decodeUnknownSync(
  Schema.Struct({ path: Schema.String, secret: Schema.String }),
);

/** Sends a signed-in webhook the way an outside service does. */
const deliver = async (machine: Machine, taskId: string, text: string) => {
  const { path, secret } = decodeWebhook(await machine.get(`/api/schedules/${taskId}/webhook`));
  return () =>
    fetch(machine.url() + path, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      body: text,
    });
};

const createAgent = async (machine: Machine, input: Record<string, unknown> = {}) => {
  const project = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
    (await machine.post("/api/projects/scratch", {})).body,
  );
  const created = await machine.post("/api/agents", {
    projectId: project.id,
    startOnboarding: false,
    name: "Crab",
    ...input,
  });

  return Schema.decodeUnknownSync(Agent)(created.body);
};

describe("a lead that moved", () => {
  test("runs its due schedule once, on its new machine, and keeps its history", async () => {
    await using t = await movedDutiesHarness();
    const lead = await t.idleLead(t.laptop);
    const task = await t.schedule(t.laptop, lead);
    t.makeDue(t.laptop, task.id);
    await t.settle(() => t.heard(t.laptop, lead.id, STANDUP) > 0);
    expect(t.heard(t.laptop, lead.id, STANDUP)).toBe(1);
    await t.moveTo(t.laptop, lead.id, bId);

    t.makeDue(t.laptop, task.id);
    t.makeDue(t.workstation, task.id);
    await t.settle(() => t.heard(t.workstation, lead.id, STANDUP) > 0);

    expect(t.heard(t.workstation, lead.id, STANDUP)).toBe(1);
    expect(t.heard(t.laptop, lead.id, STANDUP)).toBe(1);
    expect(await t.workstation.get(`/api/schedules/${task.id}/runs`)).toHaveLength(2);
    expect(await t.laptop.get("/api/schedules")).toEqual([]);
  }, 30_000);

  test("runs a one-time schedule once and leaves it finished", async () => {
    await using t = await movedDutiesHarness();
    const lead = await t.idleLead(t.laptop);
    const runAt = new Date(Date.now() + 3_600_000).toISOString();
    const task = await t.schedule(t.laptop, lead, { cronExpression: undefined, runAt });
    await t.moveTo(t.laptop, lead.id, bId);

    t.makeDue(t.workstation, task.id);
    await t.settle(() => t.heard(t.workstation, lead.id, STANDUP) > 0);
    await t.moveTo(t.laptop, lead.id, null);
    await t.settle(() => t.heard(t.workstation, lead.id, STANDUP) > 0);

    expect(t.heard(t.workstation, lead.id, STANDUP)).toBe(1);
    expect(t.heard(t.laptop, lead.id, STANDUP)).toBe(0);
    expect(taskRow(t.laptop, task.id)).toMatchObject({ enabled: 0, run_count: 1 });
  }, 30_000);

  test("triages issues on its new machine", async () => {
    await using t = await movedDutiesHarness();
    const agent = await createAgent(t.laptop);
    const lead = { id: agent.primaryThreadId, projectId: agent.projectId! };
    const task = await t.schedule(t.laptop, lead, {
      automation: {
        agentId: agent.id,
        cadence: { kind: "interval", hours: 24 },
        start: 0,
        end: 24,
        scuttle: { states: ["backlog"], labels: [] },
        github: null,
        action: "triage",
        verification: [],
        workerModel: SONNET_4_5,
        maxWorkers: 1,
      },
    });
    await t.moveTo(t.laptop, lead.id, bId);

    t.makeDue(t.workstation, task.id);
    await t.settle(() => t.turnsOn(t.workstation, lead.id).length > 0);

    const runs = (await t.workstation.get(`/api/schedules/${task.id}/runs`)) as unknown[];
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ threadId: lead.id, triage: { issues: [] } });
    expect(t.turnsOn(t.laptop, lead.id)).toHaveLength(0);
  }, 30_000);

  test("gets a webhook sent to its old machine once, also when the reply was lost", async () => {
    await using t = await movedDutiesHarness();
    const lead = await t.idleLead(t.laptop);
    const task = await t.schedule(t.laptop, lead, { webhook: true });
    const send = await deliver(t.laptop, task.id, "build 42 failed");
    await t.moveTo(t.laptop, lead.id, bId);
    let lost = false;
    t.relay.intercept((call, phase) => {
      if (lost || phase !== "reply" || !call.endsWith("/webhook/deliver")) return undefined;
      lost = true;
      return unavailable();
    });

    const response = await send();
    await t.settle(() => t.heard(t.workstation, lead.id, "build 42 failed") > 0);

    expect(lost).toBe(true);
    expect(response.status).toBe(202);
    expect(t.heard(t.workstation, lead.id, "build 42 failed")).toBe(1);
    expect(t.heard(t.laptop, lead.id, "build 42 failed")).toBe(0);
  }, 30_000);

  test("has its webhook senders try again while its machine is offline", async () => {
    await using t = await movedDutiesHarness();
    const lead = await t.idleLead(t.laptop);
    const task = await t.schedule(t.laptop, lead, { webhook: true });
    const send = await deliver(t.laptop, task.id, "build 42 failed");
    await t.moveTo(t.laptop, lead.id, bId);

    t.relay.setOffline(true);
    expect((await send()).status).toBe(503);
    t.relay.setOffline(false);
    await waitUntil(async () => (await send()).status === 202, 10_000);

    await t.settle(() => t.heard(t.workstation, lead.id, "build 42 failed") > 0);
    expect(t.heard(t.workstation, lead.id, "build 42 failed")).toBe(1);
  }, 30_000);

  test("hears once that its pull request passed", async () => {
    await using t = await movedDutiesHarness();
    const lead = await t.idleLead(t.laptop);
    await t.watchPr(t.laptop, lead.id);
    await t.poll(t.laptop);
    await t.moveTo(t.laptop, lead.id, bId);

    t.github.passChecks();
    await t.settle(() => t.heard(t.workstation, lead.id, PASSED) > 0);

    expect(t.heard(t.workstation, lead.id, PASSED)).toBe(1);
    expect(t.heard(t.laptop, lead.id, PASSED)).toBe(0);
    expect(await t.laptop.get("/api/pr-watches")).toEqual([]);
  }, 30_000);

  test("still checks in, on its new machine only", async () => {
    await using t = await movedDutiesHarness();
    const agent = await createAgent(t.laptop, { checkInIntervalMinutes: 5 });
    await t.moveTo(t.laptop, agent.primaryThreadId, bId);

    const checkedIn = async (machine: Machine) => {
      const asked: string[] = [];
      await Effect.runPromise(
        runDueCheckIns({
          listAgents: () => listAgents(machine.db),
          runCheckIn: (id) => {
            asked.push(id);
            return Effect.die("Only the choice of agents matters here.");
          },
          now: () => Date.now() + 3_600_000,
        }),
      );
      return asked;
    };
    expect(await checkedIn(t.workstation)).toEqual([agent.id]);
    expect(await checkedIn(t.laptop)).toEqual([]);
  }, 30_000);

  test("takes its schedules with it when its old copy is deleted", async () => {
    await using t = await movedDutiesHarness();
    const lead = await t.idleLead(t.laptop);
    const task = await t.schedule(t.laptop, lead);
    await t.moveTo(t.laptop, lead.id, bId);

    t.laptop.db.run("PRAGMA foreign_keys = ON");
    t.laptop.db.query("DELETE FROM threads WHERE id = ?").run(lead.id);

    expect(taskRow(t.laptop, task.id)).toBeNull();
    expect(taskRow(t.workstation, task.id)).toMatchObject({ enabled: 1 });
  }, 30_000);
});

describe("what stays behind", () => {
  test("a project's own schedule keeps running where it is", async () => {
    await using t = await movedDutiesHarness();
    const lead = await t.idleLead(t.laptop);
    const task = await t.schedule(t.laptop, lead, {
      threadId: undefined,
      prompt: "Sweep the logs",
    });
    await t.moveTo(t.laptop, lead.id, bId);

    t.makeDue(t.laptop, task.id);
    const findSweeps = () => t.turns.filter(({ input }) => input.prompt.includes("Sweep the logs"));
    await t.settle(() => findSweeps().length > 0);

    const sweeps = findSweeps();
    expect(sweeps).toHaveLength(1);
    expect(sweeps[0]!.input.mcpServer?.url).toStartWith(t.laptop.url());
    expect(taskRow(t.workstation, task.id)).toBeNull();
  }, 30_000);

  test("a worker's pull request watch wakes that worker where it runs", async () => {
    await using t = await movedDutiesHarness();
    const { lead, childThreadId, turn } = await t.leadWithWorker(t.laptop);
    await t.watchPr(t.laptop, childThreadId);
    await t.moveTo(t.laptop, lead.id, bId);
    turn.finish({ finalText: "Opened the pull request." });
    await waitUntil(() => t.wakeups(t.workstation, lead.id).length > 0);

    t.github.passChecks();
    await t.settle(() => t.heard(t.laptop, childThreadId, PASSED) > 0);

    expect(t.heard(t.laptop, childThreadId, PASSED)).toBe(1);
    expect(t.heard(t.workstation, lead.id, PASSED)).toBe(0);
  }, 30_000);
});
