import { expect, it } from "bun:test";
import { Agent } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { readAgentByPrimaryThreadId } from "../../src/services/agent/agentStore.ts";
import { listQueuedTurnsByThread } from "../../src/services/threadQueueStore.ts";
import { readRemoteDelegationById } from "../../src/services/environment/remote/remoteDelegationStore.ts";
import { waitUntil } from "../support/wait.ts";
import { HOLD, type Machine, movedLeadHarness } from "./movedLeadHarness.ts";
import { aId, bId } from "./twoServerHarness.ts";

const unavailable = () => new Response(null, { status: 503 });
const pendingSteps = (machine: Machine) =>
  machine.db.query("SELECT phase FROM lead_handoffs ORDER BY created_at").all();

it("queues a move behind the running turn, can cancel it, and applies it when the turn ends", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const lead = await t.createLead(laptop, `${HOLD}: write the parser`);
  await waitUntil(() => t.turnsOn(laptop, lead.id).length === 1);

  const queued = await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  expect(queued).toMatchObject({ status: 200, body: { kind: "queued" } });
  expect(laptop.thread(lead.id)?.pendingEnvironmentMove?.to?.id).toBe(bId);
  const canceled = await t.move(laptop, lead.id, { targetEnvironmentId: null });
  expect(canceled).toMatchObject({ status: 200, body: { kind: "cancelled" } });
  t.turnsOn(laptop, lead.id)[0]!.finish({ finalText: "Parsed." });
  await waitUntil(() => t.isIdle(laptop, lead.id));
  await Bun.sleep(200);
  expect(laptop.thread(lead.id)?.environment).toBeUndefined();

  const second = await t.leadTurn(laptop, lead.id, `${HOLD}: add tests`);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  second.finish({ finalText: "Tested." });
  await waitUntil(() => laptop.thread(lead.id)?.environment?.id === bId);
  await waitUntil(() => workstation.thread(lead.id) !== null);
  expect(workstation.thread(lead.id)?.activeSummary).toContain("Tested.");
}, 20_000);

it("keeps the lead at home when the target refuses, with the reason and nothing left behind", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId } = await t.leadWithWorker(laptop);
  t.relay.intercept((call, phase) =>
    phase === "request" && call.endsWith("handoff-import")
      ? Response.json({ error: "The disk is full." }, { status: 400 })
      : undefined,
  );

  const refused = await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  expect(refused).toMatchObject({ status: 400, body: { error: "The disk is full." } });
  expect(laptop.thread(lead.id)?.environment).toBeUndefined();
  expect(workstation.thread(lead.id)).toBeNull();
  expect(pendingSteps(laptop)).toEqual([]);

  t.relay.intercept(() => undefined);
  expect((await t.move(laptop, lead.id, { targetEnvironmentId: bId })).status).toBe(200);
  expect(readRemoteDelegationById(workstation.db, delegationId)?.status).toBe("running");
}, 20_000);

it("drops the copy on the target when the reply to the import is lost", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead } = await t.leadWithWorker(laptop);
  t.relay.intercept((call, phase) =>
    call.endsWith("handoff-import") && phase === "reply" ? unavailable() : undefined,
  );

  const failed = await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  expect(failed.status).toBe(503);
  expect(laptop.thread(lead.id)?.environment).toBeUndefined();
  await waitUntil(() => pendingSteps(laptop).length === 0);
  expect(workstation.thread(lead.id)).toBeNull();
  expect(
    workstation.db.query("SELECT 1 FROM inbound_requests WHERE state = 'running'").get(),
  ).toBeNull();
}, 20_000);

it("starts the lead exactly once after the connection drops at the last step and the laptop restarts", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId } = await t.leadWithWorker(laptop);
  t.relay.intercept((call) => (call.endsWith("handoff-complete") ? unavailable() : undefined));

  const moved = await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  expect(moved).toMatchObject({ status: 200, body: { kind: "moved" } });
  expect(laptop.thread(lead.id)?.environment?.id).toBe(bId);
  expect(workstation.thread(lead.id)).toBeNull();
  expect(pendingSteps(laptop)).toEqual([{ phase: "completing" }]);

  await laptop.restart();
  t.relay.intercept(() => undefined);
  await waitUntil(() => workstation.thread(lead.id) !== null, 10_000);
  await waitUntil(() => pendingSteps(laptop).length === 0, 10_000);
  expect(readRemoteDelegationById(workstation.db, delegationId)).not.toBeNull();
}, 40_000);

it("takes the lead back when the target lost the saved copy", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, turn } = await t.leadWithWorker(laptop);
  t.relay.intercept((call) => {
    if (call.endsWith("handoff-complete"))
      workstation.db.run("DELETE FROM inbound_requests WHERE state = 'running'");
    return undefined;
  });

  const failed = await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  expect(failed.status).toBe(409);
  expect(laptop.thread(lead.id)).toMatchObject({ status: { kind: "error" } });
  expect(laptop.thread(lead.id)?.environment).toBeUndefined();
  expect(workstation.thread(lead.id)).toBeNull();

  turn.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(laptop, lead.id).length === 1);
}, 20_000);

it("continues at home without the offline machine, which then lets go of the lead", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead } = await t.leadWithWorker(laptop);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  const away = await t.leadTurn(workstation, lead.id, `${HOLD}: keep going`);
  await t.enqueue(workstation, lead.id, "Then write docs");
  t.relay.setOffline(true);

  const blocked = await t.move(laptop, lead.id, { targetEnvironmentId: null });
  expect(blocked.status).toBe(503);
  expect(laptop.thread(lead.id)?.environment?.id).toBe(bId);
  const back = await laptop.post(`/api/threads/${lead.id}/handoff-environment`, {
    targetEnvironmentId: null,
    discardRemoteWork: true,
  });
  expect(back.status).toBe(200);
  expect(laptop.thread(lead.id)?.environment).toBeUndefined();

  t.relay.setOffline(false);
  await waitUntil(() => workstation.thread(lead.id)?.environment?.id === aId, 15_000);
  expect(away.input.signal.aborted).toBe(true);
  await waitUntil(() => pendingSteps(laptop).length === 0);
  expect(listQueuedTurnsByThread(workstation.db, lead.id)).toEqual([]);
  await waitUntil(() =>
    t.turnsOn(laptop, lead.id).some(({ input }) => input.prompt.includes("Then write docs")),
  );
}, 40_000);

it("moves an agent with its profile and leaves no second active one", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const agent = await createAgent(laptop, { name: "Crab", purpose: "Ship Scuttle" });

  const moved = await laptop.post(`/api/agents/${agent.id}/handoff-environment`, {
    targetEnvironmentId: bId,
  });
  expect(moved.status).toBe(200);
  expect(readAgentByPrimaryThreadId(workstation.db, agent.primaryThreadId)).toMatchObject({
    id: agent.id,
    name: "Crab",
    purpose: "Ship Scuttle",
  });
  expect(laptop.thread(agent.primaryThreadId)?.environment?.id).toBe(bId);
  expect(workstation.thread(agent.primaryThreadId)?.environment).toBeUndefined();
}, 20_000);

it("refuses to move an orchestrator, now or later", async () => {
  await using t = await movedLeadHarness();
  const { laptop } = t;
  const agent = await createAgent(laptop, { name: "Atlas", kind: "orchestrator" });

  for (const path of [
    `/api/agents/${agent.id}/handoff-environment`,
    `/api/threads/${agent.primaryThreadId}/environment-move`,
  ]) {
    const refused = await laptop.post(path, { targetEnvironmentId: bId });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain("stays on this machine");
  }
  expect(laptop.thread(agent.primaryThreadId)?.environment).toBeUndefined();
}, 20_000);

it("refuses a machine with an older Scuttle before anything is written", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead } = await t.leadWithWorker(laptop);
  const capabilities = (await (await fetch(`${workstation.url()}/api/capabilities`)).json()) as {
    features: string[];
  };
  t.relay.intercept((call, phase) =>
    phase === "reply" && call.includes("/api/capabilities")
      ? Response.json({
          ...capabilities,
          features: capabilities.features.filter((feature) => feature !== "lead-handoff"),
        })
      : undefined,
  );
  const before = laptop.thread(lead.id);

  const refused = await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  expect(refused).toMatchObject({
    status: 400,
    body: { error: `Update Scuttle on ${bId}, then move again.` },
  });
  expect(laptop.thread(lead.id)).toEqual(before);
  expect(t.relay.calls.some((call) => call.includes("handoff"))).toBe(false);
}, 20_000);

it("tells an older machine that asks for a move to update", async () => {
  await using t = await movedLeadHarness();
  const lead = await t.createLead(t.workstation);

  const refused = await t.workstation.post(`/api/threads/${lead.id}/handoff-export`, {});
  expect(refused.status).toBe(400);
  expect(JSON.stringify(refused.body)).toContain("same version of Scuttle");
  expect(t.workstation.thread(lead.id)?.environment).toBeUndefined();
}, 20_000);

const createAgent = async (machine: Machine, input: Record<string, unknown>) => {
  const project = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
    (await machine.post("/api/projects/scratch", {})).body,
  );
  const created = await machine.post("/api/agents", {
    ...(input.kind === "orchestrator" ? {} : { projectId: project.id }),
    startOnboarding: false,
    ...input,
  });

  return Schema.decodeUnknownSync(Agent)(created.body);
};
