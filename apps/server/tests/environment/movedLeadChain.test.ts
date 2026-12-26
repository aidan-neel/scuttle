import { expect, it } from "bun:test";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { readRemoteDelegationById } from "../../src/services/environment/remote/remoteDelegationStore.ts";
import { waitUntil } from "../support/wait.ts";
import { cId, movedLeadHarness } from "./movedLeadHarness.ts";
import { aId, bId } from "./twoServerHarness.ts";

/** A lead that went from the laptop over the workstation to the homeserver. Its worker stayed. */
const twiceMovedLead = async (t: Awaited<ReturnType<typeof movedLeadHarness>>) => {
  const homeserver = t.homeserver!;
  const started = await t.leadWithWorker(t.laptop);
  const { lead } = started;
  expect((await t.move(t.laptop, lead.id, { targetEnvironmentId: bId })).status).toBe(200);
  await waitUntil(() => t.isIdle(t.workstation, lead.id));
  const onward = await t.move(t.workstation, lead.id, { targetEnvironmentId: cId });
  expect(onward.status).toBe(200);
  expect(homeserver.thread(lead.id)?.environment).toBeUndefined();

  return { ...started, homeserver };
};

it("reports a worker's result once to a lead that moved twice", async () => {
  await using t = await movedLeadHarness({ homeserver: true });
  const { lead, delegationId, turn, homeserver } = await twiceMovedLead(t);
  expect(readRemoteDelegationById(homeserver.db, delegationId)?.status).toBe("running");

  turn.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(homeserver, lead.id).length > 0, 20_000);
  await Bun.sleep(1_000);
  expect(t.wakeups(homeserver, lead.id)).toHaveLength(1);
  expect(t.wakeups(t.workstation, lead.id)).toHaveLength(0);
  expect(t.wakeups(t.laptop, lead.id)).toHaveLength(0);
}, 40_000);

it("brings the worker home when a lead that moved twice returns to where it started", async () => {
  await using t = await movedLeadHarness({ homeserver: true });
  const { lead, delegationId, turn, homeserver } = await twiceMovedLead(t);

  const back = await t.move(homeserver, lead.id, { targetEnvironmentId: aId });
  expect(back.status).toBe(200);
  expect(t.laptop.thread(lead.id)?.environment).toBeUndefined();
  expect(t.laptop.db.query("SELECT id FROM agent_delegations").all()).toEqual([
    { id: delegationId },
  ]);
  expect(readDelegationByDelegationId(t.laptop.db, delegationId)?.status).toBe("running");

  turn.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(t.laptop, lead.id).length > 0);
  await Bun.sleep(1_000);
  expect(t.wakeups(t.laptop, lead.id)).toHaveLength(1);
  expect(t.wakeups(homeserver, lead.id)).toHaveLength(0);
}, 40_000);

it("keeps the lead on one machine when it is taken back from one it had already left", async () => {
  await using t = await movedLeadHarness({ homeserver: true });
  const { lead, delegationId, homeserver } = await twiceMovedLead(t);

  await t.laptop.post(`/api/threads/${lead.id}/handoff-environment`, {
    targetEnvironmentId: null,
    discardRemoteWork: true,
  });
  await waitUntil(() => homeserver.thread(lead.id)?.environment?.id === aId, 10_000);
  expect(t.laptop.thread(lead.id)?.environment).toBeUndefined();
  expect(t.workstation.thread(lead.id)?.environment?.id).toBe(cId);
  await waitUntil(
    () => t.laptop.db.query("SELECT 1 FROM lead_handoffs").all().length === 0,
    10_000,
  );
  expect(t.laptop.db.query("SELECT id FROM agent_delegations").all()).toEqual([
    { id: delegationId },
  ]);
}, 40_000);
