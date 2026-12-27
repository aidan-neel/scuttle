import { describe, expect, test } from "bun:test";
import { waitUntil } from "../support/wait.ts";
import { HOLD } from "./movedLeadHarness.ts";
import { movedDutiesHarness, openSteps, PAST, taskRow, unavailable } from "./movedDutiesHarness.ts";
import { bId } from "./twoServerHarness.ts";

const STANDUP = "Write the standup";
const PASSED = "PR watch is now settled.";

type Harness = Awaited<ReturnType<typeof movedDutiesHarness>>;

/** An idle lead on the laptop with a schedule and a watched pull request. */
const leadWithDuties = async (t: Harness, input = {}) => {
  const lead = await t.idleLead(t.laptop);
  const task = await t.schedule(t.laptop, lead, input);
  await t.watchPr(t.laptop, lead.id);
  await t.poll(t.laptop);

  return { lead, task };
};

/** Lets the schedule come due and the pull request pass, on whichever machine acts on them. */
const bothHappen = async (t: Harness, threadId: string, taskId: string) => {
  t.makeDue(t.laptop, taskId);
  t.makeDue(t.workstation, taskId);
  t.github.passChecks();
  await t.settle(() => isHeard(t, threadId, STANDUP) && isHeard(t, threadId, PASSED));
};

const isHeard = (t: Harness, threadId: string, text: string) =>
  t.heard(t.laptop, threadId, text) + t.heard(t.workstation, threadId, text) > 0;

const heardOn = (t: Harness, threadId: string) => ({
  laptop: [t.heard(t.laptop, threadId, STANDUP), t.heard(t.laptop, threadId, PASSED)],
  workstation: [
    t.heard(t.workstation, threadId, STANDUP),
    t.heard(t.workstation, threadId, PASSED),
  ],
});

describe("a move that fails", () => {
  test("leaves schedules and watches working at home when the target refuses", async () => {
    await using t = await movedDutiesHarness();
    const { lead, task } = await leadWithDuties(t);
    t.relay.intercept((call, phase) =>
      phase === "request" && call.endsWith("handoff-import")
        ? Response.json({ error: "The disk is full." }, { status: 400 })
        : undefined,
    );
    expect((await t.move(t.laptop, lead.id, { targetEnvironmentId: bId })).status).toBe(400);

    await bothHappen(t, lead.id, task.id);

    expect(heardOn(t, lead.id)).toEqual({ laptop: [1, 1], workstation: [0, 0] });
  }, 30_000);

  test("brings them back when the target lost the copy", async () => {
    await using t = await movedDutiesHarness();
    const { lead, task } = await leadWithDuties(t);
    t.relay.intercept((call) => {
      if (call.endsWith("handoff-complete"))
        t.workstation.db.run("DELETE FROM inbound_requests WHERE state = 'running'");
      return undefined;
    });
    expect((await t.move(t.laptop, lead.id, { targetEnvironmentId: bId })).status).toBe(409);

    await bothHappen(t, lead.id, task.id);

    expect(heardOn(t, lead.id)).toEqual({ laptop: [1, 1], workstation: [0, 0] });
  }, 30_000);

  test("runs nothing between the last two steps, and once after a restart finished them", async () => {
    await using t = await movedDutiesHarness();
    const { lead, task } = await leadWithDuties(t);
    t.relay.intercept((call) => (call.endsWith("handoff-complete") ? unavailable() : undefined));
    t.makeDue(t.laptop, task.id);
    await t.moveTo(t.laptop, lead.id, bId);
    t.github.passChecks();
    await t.restart(t.laptop);
    await t.settle();
    expect(heardOn(t, lead.id)).toEqual({ laptop: [0, 0], workstation: [0, 0] });

    t.relay.intercept(() => undefined);
    await waitUntil(() => openSteps(t.laptop).length === 0, 10_000);
    await t.restart(t.workstation);
    await t.settle(() => isHeard(t, lead.id, STANDUP) && isHeard(t, lead.id, PASSED));

    expect(heardOn(t, lead.id)).toEqual({ laptop: [0, 0], workstation: [1, 1] });
  }, 40_000);
});

describe("a lead that comes back", () => {
  test("brings its schedules and watches home as it last had them", async () => {
    await using t = await movedDutiesHarness();
    const { lead, task } = await leadWithDuties(t);
    await t.moveTo(t.laptop, lead.id, bId);
    const added = await t.schedule(t.workstation, t.workstation.thread(lead.id)!, {
      name: "Added there",
    });
    await t.moveTo(t.laptop, lead.id, null);

    await bothHappen(t, lead.id, task.id);

    expect(heardOn(t, lead.id)).toEqual({ laptop: [1, 1], workstation: [0, 0] });
    expect(taskRow(t.laptop, added.id)).toMatchObject({ enabled: 1 });
    expect(await t.workstation.get("/api/schedules")).toEqual([]);
  }, 30_000);

  test("doesn't bring back a schedule that was deleted on the other machine", async () => {
    await using t = await movedDutiesHarness();
    const { lead, task } = await leadWithDuties(t);
    await t.moveTo(t.laptop, lead.id, bId);
    await fetch(`${t.workstation.url()}/api/schedules/${task.id}`, { method: "DELETE" });

    await t.moveTo(t.laptop, lead.id, null);

    expect(taskRow(t.laptop, task.id)).toBeNull();
  }, 30_000);
});

describe("a lead taken back from an offline machine", () => {
  const oneShot = () => ({
    cronExpression: undefined,
    runAt: new Date(Date.now() + 3_600_000).toISOString(),
  });

  test("runs a missed one-time schedule once when that machine didn't", async () => {
    await using t = await movedDutiesHarness();
    const { lead, task } = await leadWithDuties(t, oneShot());
    await t.moveTo(t.laptop, lead.id, bId);
    t.relay.setOffline(true);
    t.makeDue(t.laptop, task.id);
    t.makeDue(t.workstation, task.id);
    await t.takeBack(t.laptop, lead.id);
    await t.tick(t.laptop);
    expect(t.heard(t.laptop, lead.id, STANDUP)).toBe(0);
    expect(taskRow(t.laptop, task.id)?.last_error).toContain(`while the agent was on ${bId}`);

    t.relay.setOffline(false);
    await waitUntil(() => openSteps(t.laptop).length === 0, 15_000);
    await t.settle(() => isHeard(t, lead.id, STANDUP));

    expect(heardOn(t, lead.id)).toMatchObject({ laptop: [1, 0], workstation: [0, 0] });
    expect(taskRow(t.laptop, task.id)).toMatchObject({ enabled: 0, run_count: 1 });
  }, 40_000);

  test("doesn't repeat a one-time schedule that machine already ran", async () => {
    await using t = await movedDutiesHarness();
    const { lead, task } = await leadWithDuties(t, oneShot());
    await t.moveTo(t.laptop, lead.id, bId);
    t.relay.setOffline(true);
    t.makeDue(t.laptop, task.id);
    t.makeDue(t.workstation, task.id);
    await t.tick(t.workstation);
    await waitUntil(() => t.isIdle(t.workstation, lead.id));
    await t.takeBack(t.laptop, lead.id);

    t.relay.setOffline(false);
    await waitUntil(() => openSteps(t.laptop).length === 0, 15_000);
    await t.settle(() => isHeard(t, lead.id, STANDUP));

    expect(heardOn(t, lead.id)).toMatchObject({ laptop: [0, 0], workstation: [1, 0] });
    expect(taskRow(t.laptop, task.id)).toMatchObject({ enabled: 0, run_count: 1 });
  }, 40_000);
});

describe("events around a move", () => {
  test("a schedule that comes due before a queued move runs once, after it", async () => {
    await using t = await movedDutiesHarness();
    const { lead, task } = await leadWithDuties(t);
    const turn = await t.leadTurn(t.laptop, lead.id, `${HOLD}: keep going`);
    await t.moveTo(t.laptop, lead.id, bId);
    t.makeDue(t.laptop, task.id);
    await t.tick(t.laptop);
    expect(taskRow(t.laptop, task.id)).toMatchObject({ next_run_at: PAST, run_count: 0 });

    turn.finish({ finalText: "Done." });
    await waitUntil(() => t.workstation.thread(lead.id) !== null);
    await t.settle(() => isHeard(t, lead.id, STANDUP));

    expect(heardOn(t, lead.id)).toEqual({ laptop: [0, 0], workstation: [1, 0] });
  }, 30_000);

  test("a scheduled run in progress finishes before the lead moves", async () => {
    await using t = await movedDutiesHarness();
    const { lead, task } = await leadWithDuties(t, { prompt: `${HOLD}: ${STANDUP}` });
    t.makeDue(t.laptop, task.id);
    await t.tick(t.laptop);
    await waitUntil(() => t.heard(t.laptop, lead.id, STANDUP) === 1);
    await t.moveTo(t.laptop, lead.id, bId);
    expect(t.workstation.thread(lead.id)).toBeNull();

    t.turnsOn(t.laptop, lead.id).at(-1)!.finish({ finalText: "Standup written." });
    await waitUntil(() => t.workstation.thread(lead.id) !== null);
    await t.settle(() => isHeard(t, lead.id, STANDUP));

    expect(heardOn(t, lead.id)).toEqual({ laptop: [1, 0], workstation: [0, 0] });
    expect(await t.workstation.get(`/api/schedules/${task.id}/runs`)).toMatchObject([
      { status: "completed" },
    ]);
  }, 30_000);

  test("a pull request read during the move isn't reported by both machines", async () => {
    await using t = await movedDutiesHarness();
    const { lead } = await leadWithDuties(t);
    t.github.passChecks();
    const answer = t.github.hold();
    const reading = t.poll(t.laptop);
    await t.moveTo(t.laptop, lead.id, bId);
    answer();
    await reading;

    await t.settle(() => isHeard(t, lead.id, PASSED));

    expect(heardOn(t, lead.id)).toEqual({ laptop: [0, 0], workstation: [0, 1] });
  }, 30_000);
});
