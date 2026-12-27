import { expect, it } from "bun:test";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { readRemoteDelegationById } from "../../src/services/environment/remote/remoteDelegationStore.ts";
import { waitUntil } from "../support/wait.ts";
import { HOLD, movedLeadHarness } from "./movedLeadHarness.ts";
import { bId } from "./twoServerHarness.ts";

const settled = () => Bun.sleep(600);

it("follows a worker the lead started on the machine it leaves again", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const lead = await t.createLead(laptop);
  await waitUntil(() => t.isIdle(laptop, lead.id) && t.turnsOn(laptop, lead.id).length > 0);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  await t.leadTurn(workstation, lead.id);
  await waitUntil(() => t.isIdle(workstation, lead.id));
  const { delegationId, turn } = await t.delegate(workstation, lead.id);

  await t.move(laptop, lead.id, { targetEnvironmentId: null });
  expect(readRemoteDelegationById(laptop.db, delegationId)).toMatchObject({
    status: "running",
    remote: { environment: { id: bId } },
  });
  turn.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(laptop, lead.id).length > 0);
  await settled();
  expect(t.wakeups(laptop, lead.id)).toHaveLength(1);
  expect(t.wakeups(workstation, lead.id)).toHaveLength(0);
}, 20_000);

it("brings a worker home when its lead moves to the machine the worker runs on", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const lead = await t.createLead(laptop);
  await waitUntil(() => t.isIdle(laptop, lead.id) && t.turnsOn(laptop, lead.id).length > 0);
  const { delegationId } = await t.delegate(laptop, lead.id, {
    environmentId: bId,
    scratch: true,
  });
  const remote = readRemoteDelegationById(laptop.db, delegationId)!.remote;

  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  expect(readRemoteDelegationById(laptop.db, delegationId)).toBeNull();
  const home = readDelegationByDelegationId(workstation.db, remote.delegationId);
  expect(home).toMatchObject({ status: "running", parentThreadId: lead.id });
  expect(home?.remote).toBeUndefined();

  t.turnsOn(workstation, remote.threadId)[0]!.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(workstation, lead.id).length > 0);
  await settled();
  expect(t.wakeups(workstation, lead.id)).toHaveLength(1);
}, 20_000);

it("adopts the workers of a lead that was taken back while its machine was offline", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const lead = await t.createLead(laptop);
  await waitUntil(() => t.isIdle(laptop, lead.id) && t.turnsOn(laptop, lead.id).length > 0);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  await t.leadTurn(workstation, lead.id);
  await waitUntil(() => t.isIdle(workstation, lead.id));
  const { delegationId, turn } = await t.delegate(workstation, lead.id);
  t.relay.setOffline(true);
  await laptop.post(`/api/threads/${lead.id}/handoff-environment`, {
    targetEnvironmentId: null,
    discardRemoteWork: true,
  });
  expect(readDelegationByDelegationId(laptop.db, delegationId)).toBeNull();

  t.relay.setOffline(false);
  await waitUntil(() => readRemoteDelegationById(laptop.db, delegationId) !== null, 15_000);
  turn.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(laptop, lead.id).length > 0);
  await settled();
  expect(t.wakeups(laptop, lead.id)).toHaveLength(1);
  expect(turn.input.prompt).toContain(HOLD);
}, 40_000);

it("says what a move leaves behind, also for a lead on another machine", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead } = await t.leadWithWorker(laptop);
  const ready = {
    kind: "ready",
    isRunning: false,
    uncommittedFiles: 0,
    unpushedCommits: 0,
    queuedWithAttachments: 0,
    webhooks: 0,
    watchedForges: [],
    triagesIssues: false,
  };
  const preview = () => laptop.get(`/api/threads/${lead.id}/environment-move`);
  expect(await preview()).toEqual({ ...ready, activeWorkers: 1 });

  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  expect(await preview()).toEqual({ ...ready, activeWorkers: 1 });
  expect(workstation.thread(lead.id)?.environment).toBeUndefined();

  t.relay.setOffline(true);
  expect(await preview()).toEqual({
    kind: "unreachable",
    environment: { id: bId, name: bId },
  });
}, 20_000);
