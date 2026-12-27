import { expect, it } from "bun:test";
import { Agent } from "@scuttle/contracts";
import { AgentIssueId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { insertIssue } from "../../src/services/agent/agentIssueStore.ts";
import { waitUntil } from "../support/wait.ts";
import { cId, HOLD, type Machine, movedLeadHarness } from "./movedLeadHarness.ts";
import { aId, bId } from "./twoServerHarness.ts";

const unavailable = () => new Response(null, { status: 503 });
const refusal = (status: number) => () =>
  Response.json({ error: "The conversation changed there." }, { status });
const steps = (machine: Machine) => machine.db.query("SELECT phase FROM lead_handoffs").all();
const takeBack = (machine: Machine, threadId: string) =>
  machine.post(`/api/threads/${threadId}/handoff-environment`, {
    targetEnvironmentId: null,
    discardRemoteWork: true,
  });

const movedLead = async (t: Awaited<ReturnType<typeof movedLeadHarness>>) => {
  const lead = await t.createLead(t.laptop);
  await waitUntil(() => t.isIdle(t.laptop, lead.id) && t.turnsOn(t.laptop, lead.id).length > 0);
  expect((await t.move(t.laptop, lead.id, { targetEnvironmentId: bId })).status).toBe(200);

  return lead;
};

it("answers and stays movable when the other machine refuses to let go", async () => {
  await using t = await movedLeadHarness();
  const lead = await movedLead(t);
  t.relay.intercept((call, phase) =>
    phase === "request" && call.endsWith("handoff-release") ? refusal(409)() : undefined,
  );

  const refused = await t.move(t.laptop, lead.id, { targetEnvironmentId: null });
  expect(refused.status).toBe(409);
  expect(steps(t.laptop)).toEqual([]);

  t.relay.intercept(() => undefined);
  expect((await t.move(t.laptop, lead.id, { targetEnvironmentId: null })).status).toBe(200);
  expect(t.laptop.thread(lead.id)?.environment).toBeUndefined();
}, 15_000);

it("keeps a turn that ran on the other machine while its release was held up", async () => {
  await using t = await movedLeadHarness();
  const lead = await movedLead(t);
  t.relay.intercept((call) => (call.endsWith("handoff-release") ? unavailable() : undefined));
  await t.move(t.laptop, lead.id, { targetEnvironmentId: null });
  await t.leadTurn(t.workstation, lead.id, "Write the docs meanwhile");
  await waitUntil(() => t.isIdle(t.workstation, lead.id));

  t.relay.intercept(() => undefined);
  await waitUntil(() => steps(t.laptop).length === 0, 10_000);
  const owner = t.laptop.thread(lead.id)?.environment ? t.workstation : t.laptop;
  expect(
    owner.db
      .query("SELECT 1 FROM turns WHERE thread_id = ? AND user_message LIKE 'Write the docs%'")
      .get(lead.id),
  ).not.toBeNull();
  expect(t.laptop.thread(lead.id)?.pendingEnvironmentMove?.failure).toContain(
    "The conversation changed on that machine",
  );
  expect((await t.move(t.laptop, lead.id, { targetEnvironmentId: null })).status).toBe(200);
  expect(t.laptop.thread(lead.id)?.pendingEnvironmentMove).toBeUndefined();
}, 20_000);

it("moves again after unreachable work was given up, also when both sides used one issue key", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const agent = await createAgent(laptop);
  const threadId = agent.primaryThreadId;
  expect((await t.move(laptop, threadId, { targetEnvironmentId: bId })).status).toBe(200);
  const addIssue = (machine: Machine, title: string) =>
    insertIssue(machine.db, {
      id: AgentIssueId.make(crypto.randomUUID()),
      agentId: agent.id,
      key: "SCUT-7",
      title,
      description: "",
      state: "todo",
      priority: "normal",
      assignee: { kind: "unassigned" },
      createdBy: "user",
      labels: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  addIssue(workstation, "Given up");
  t.relay.setOffline(true);
  expect((await takeBack(laptop, threadId)).status).toBe(200);
  addIssue(laptop, "Kept");
  t.relay.setOffline(false);
  await waitUntil(() => steps(laptop).length === 0, 15_000);

  await t.move(laptop, threadId, { targetEnvironmentId: bId });
  expect(workstation.thread(threadId)?.environment).toBeUndefined();
  expect(workstation.db.query("SELECT title FROM agent_issues").all()).toEqual([{ title: "Kept" }]);
}, 40_000);

it("refuses an agent whose id another agent on the target has, and leaves both alone", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const agent = await createAgent(laptop);
  const other = await createAgent(workstation);
  workstation.db.run("PRAGMA foreign_keys = OFF");
  workstation.db
    .query("UPDATE agents SET id = ?, name = 'Local' WHERE id = ?")
    .run(agent.id, other.id);

  const refused = await t.move(laptop, agent.primaryThreadId, { targetEnvironmentId: bId });
  expect(refused.status).toBe(409);
  expect(laptop.thread(agent.primaryThreadId)?.environment).toBeUndefined();
  expect(
    workstation.db.query("SELECT name, primary_thread_id AS thread FROM agents").all(),
  ).toEqual(expect.arrayContaining([{ name: "Local", thread: other.primaryThreadId }]));
}, 20_000);

it("doesn't bring back what the agent deleted on the other machine", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const agent = await createAgent(laptop);
  const path = `/api/agents/${agent.id}/memories`;
  const added = await laptop.post(path, { category: "fact", title: "Old", content: "Old rule" });
  expect(added.status).toBeLessThan(300);
  await t.move(laptop, agent.primaryThreadId, { targetEnvironmentId: bId });
  workstation.db.run("DELETE FROM agent_memories");

  await t.move(laptop, agent.primaryThreadId, { targetEnvironmentId: null });
  expect(laptop.thread(agent.primaryThreadId)?.environment).toBeUndefined();
  expect(laptop.db.query("SELECT id FROM agent_memories").all()).toEqual([]);
}, 20_000);

it("delivers queued messages when Connect started the lead on its new machine first", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const lead = await t.createLead(laptop, `${HOLD}: parse`);
  await waitUntil(() => t.turnsOn(laptop, lead.id).length === 1);
  await t.enqueue(laptop, lead.id, "Then write docs");
  t.relay.intercept((call) => (call.endsWith("handoff-complete") ? unavailable() : undefined));
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  t.turnsOn(laptop, lead.id)[0]!.finish({ finalText: "Parsed." });
  await waitUntil(
    () => steps(laptop).length === 1 && laptop.thread(lead.id)?.environment?.id === bId,
  );

  const saved = laptop.db
    .query<{ binding_version: number }, [string]>(
      "SELECT binding_version FROM threads WHERE id = ?",
    )
    .get(lead.id)!;
  const other = await t.createLead(workstation, "Placeholder");
  await waitUntil(() => t.isIdle(workstation, other.id));
  workstation.db.run("PRAGMA foreign_keys = OFF");
  workstation.db.query("UPDATE turns SET thread_id = ? WHERE thread_id = ?").run(lead.id, other.id);
  workstation.db
    .query("UPDATE threads SET id = ?, binding_version = ? WHERE id = ?")
    .run(lead.id, saved.binding_version, other.id);

  t.relay.intercept(() => undefined);
  await waitUntil(() => steps(laptop).length === 0, 10_000);
  await waitUntil(() =>
    t.turnsOn(workstation, lead.id).some(({ input }) => input.prompt.includes("Then write docs")),
  );
}, 30_000);

it("wakes a lead that was taken back once for a worker that never left home", async () => {
  await using t = await movedLeadHarness();
  const { laptop } = t;
  const { lead, delegationId, turn } = await t.leadWithWorker(laptop);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  t.relay.setOffline(true);
  expect((await takeBack(laptop, lead.id)).status).toBe(200);
  t.relay.setOffline(false);
  await waitUntil(() => steps(laptop).length === 0, 15_000);

  expect(laptop.db.query("SELECT id FROM agent_delegations").all()).toEqual([{ id: delegationId }]);
  turn.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(laptop, lead.id).length > 0);
  await Bun.sleep(1_000);
  expect(t.wakeups(laptop, lead.id)).toHaveLength(1);
}, 40_000);

it("holds what the old machine hands over until the lead is back from a third one", async () => {
  await using t = await movedLeadHarness({ homeserver: true });
  const { laptop, workstation } = t;
  const lead = await movedLead(t);
  await t.leadTurn(workstation, lead.id, `${HOLD}: keep going`);
  await t.enqueue(workstation, lead.id, "Then write docs");
  t.relay.intercept((call) => (call.endsWith("handoff-release") ? unavailable() : undefined));
  await takeBack(laptop, lead.id);
  await t.move(laptop, lead.id, { targetEnvironmentId: cId });
  expect(laptop.thread(lead.id)?.environment?.id).toBe(cId);

  t.relay.intercept(() => undefined);
  await waitUntil(() => workstation.thread(lead.id)?.environment?.id === aId, 10_000);
  await t.move(laptop, lead.id, { targetEnvironmentId: null });
  await waitUntil(
    () => t.turnsOn(laptop, lead.id).some(({ input }) => input.prompt.includes("Then write docs")),
    10_000,
  );
}, 40_000);

it("keeps the attachments of queued messages when the target lost the copy", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const lead = await t.createLead(laptop, `${HOLD}: parse`);
  await waitUntil(() => t.turnsOn(laptop, lead.id).length === 1);
  await t.enqueue(laptop, lead.id, "Match this");
  const attachments = JSON.stringify([
    { id: "a1", name: "shot.png", mimeType: "image/png", sizeBytes: 3 },
  ]);
  laptop.db.query("UPDATE queued_turns SET attachments_json = ?").run(attachments);
  t.relay.intercept((call) => {
    if (call.endsWith("handoff-complete"))
      workstation.db.run("DELETE FROM inbound_requests WHERE state = 'running'");
    return undefined;
  });
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  t.turnsOn(laptop, lead.id)[0]!.finish({ finalText: "Parsed." });
  const readQueue = () =>
    laptop.db.query("SELECT prompt, status, attachments_json FROM queued_turns").all();
  await waitUntil(() => t.relay.calls.some((call) => call.endsWith("handoff-complete")));
  await waitUntil(() => laptop.thread(lead.id)?.environment === undefined);

  expect(readQueue()).toEqual([
    {
      prompt: "Match this",
      status: expect.not.stringMatching("moved"),
      attachments_json: attachments,
    },
  ]);
}, 20_000);

const createAgent = async (machine: Machine) => {
  const project = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
    (await machine.post("/api/projects/scratch", {})).body,
  );
  const created = await machine.post("/api/agents", {
    projectId: project.id,
    startOnboarding: false,
    name: "Crab",
  });

  return Schema.decodeUnknownSync(Agent)(created.body);
};
