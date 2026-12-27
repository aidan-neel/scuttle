import { expect, it } from "bun:test";
import { threadRecord } from "../../src/cloud/cloudFleetRecords.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { readRemoteDelegationById } from "../../src/services/environment/remote/remoteDelegationStore.ts";
import { makeFleetCloud } from "../cloud/fakeFleetCloud.ts";
import { waitUntil } from "../support/wait.ts";
import { movedDutiesHarness, openSteps } from "./movedDutiesHarness.ts";
import { movedLeadHarness } from "./movedLeadHarness.ts";
import { aId, bId } from "./twoServerHarness.ts";

/** A lead of the workstation that the laptop only knows from Connect, with one running worker. */
const syncedLead = async (t: Awaited<ReturnType<typeof movedLeadHarness>>) => {
  const cloud = makeFleetCloud();
  t.relay.serveFleet(async (request) =>
    cloud.fake.fetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      ...(request.method === "GET" ? {} : { body: await request.text() }),
    }),
  );
  const { lead, delegationId, turn } = await t.leadWithWorker(t.workstation);
  const record = threadRecord(t.workstation.db, t.workstation.thread(lead.id)!, {
    environment: { id: bId, name: "workstation" },
    cloudProjectId: null,
    bindingVersion: 1,
    agentId: null,
  });
  if (!record) throw new Error("The lead can't be synced.");
  cloud.threads.set(lead.id, record);
  t.workstation.db.query("UPDATE threads SET binding_version = 1 WHERE id = ?").run(lead.id);

  return { cloud, lead, delegationId, turn };
};

it("continues a synced lead while its machine is offline, says its workers may still run, and adopts them later", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { cloud, lead, delegationId, turn } = await syncedLead(t);
  await laptop.post("/api/cloud/fleet/sync", {});
  t.relay.setOffline(true);

  const swapped = await laptop.post(`/api/cloud/threads/${lead.id}/environment`, {
    targetEnvironmentId: null,
  });
  expect(swapped.status).toBe(200);
  expect(cloud.threads.get(lead.id)?.environmentId).toBe(aId);
  expect(laptop.thread(lead.id)?.environment).toBeUndefined();
  expect(laptop.thread(lead.id)?.activeSummary).toContain("Workers this agent has on workstation");
  expect(readDelegationByDelegationId(laptop.db, delegationId)).toBeNull();

  t.relay.setOffline(false);
  await waitUntil(() => readRemoteDelegationById(laptop.db, delegationId) !== null, 15_000);
  expect(workstation.thread(lead.id)?.environment?.id).toBe(aId);
  turn.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(laptop, lead.id).length > 0);
  await Bun.sleep(600);
  expect(t.wakeups(laptop, lead.id)).toHaveLength(1);
  expect(t.wakeups(workstation, lead.id)).toHaveLength(0);
}, 40_000);

it("adopts the workers even when Connect told their machine about the move first", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { cloud, lead, delegationId } = await syncedLead(t);
  await laptop.post("/api/cloud/fleet/sync", {});
  t.relay.setOffline(true);
  await laptop.post(`/api/cloud/threads/${lead.id}/environment`, { targetEnvironmentId: null });
  workstation.db
    .query(
      "UPDATE threads SET environment_id = ?, environment_name = ?, remote_thread_id = id, binding_version = ? WHERE id = ?",
    )
    .run(aId, "laptop", cloud.threads.get(lead.id)!.bindingVersion, lead.id);

  t.relay.setOffline(false);
  await waitUntil(() => readRemoteDelegationById(laptop.db, delegationId) !== null, 15_000);
  expect(readRemoteDelegationById(laptop.db, delegationId)?.status).toBe("running");
}, 40_000);

it("gives a synced lead its schedules and pull request watches once its machine lets go", async () => {
  await using t = await movedDutiesHarness();
  const { laptop, workstation } = t;
  const { lead, turn } = await syncedLead(t);
  turn.finish({ finalText: "Lexer fixed." });
  const task = await t.schedule(workstation, lead);
  await t.watchPr(workstation, lead.id);
  await laptop.post("/api/cloud/fleet/sync", {});
  t.relay.setOffline(true);
  await laptop.post(`/api/cloud/threads/${lead.id}/environment`, { targetEnvironmentId: null });

  t.relay.setOffline(false);
  await waitUntil(() => openSteps(laptop).length === 0, 15_000);
  await waitUntil(() => t.isIdle(laptop, lead.id));
  t.makeDue(workstation, task.id);
  t.makeDue(laptop, task.id);
  t.github.passChecks();
  const texts = ["Write the standup", "PR watch is now settled."];
  await t.settle(() => texts.every((text) => t.heard(laptop, lead.id, text) > 0));

  for (const text of texts) {
    expect(t.heard(laptop, lead.id, text)).toBe(1);
    expect(t.heard(workstation, lead.id, text)).toBe(0);
  }
}, 40_000);
