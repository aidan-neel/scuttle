import { expect, it } from "bun:test";
import { listQueuedTurnsByThread } from "../../src/services/threadQueueStore.ts";
import { waitUntil } from "../support/wait.ts";
import { callTool, HOLD, movedLeadHarness } from "./movedLeadHarness.ts";
import { bId } from "./twoServerHarness.ts";

const runningLead = async (t: Awaited<ReturnType<typeof movedLeadHarness>>) => {
  const lead = await t.createLead(t.laptop, `${HOLD}: ship the parser`);
  await waitUntil(() => t.turnsOn(t.laptop, lead.id).length > 0);

  return { lead, turn: t.turnsOn(t.laptop, lead.id)[0]! };
};

it("moves an agent's own thread when its turn ends and goes on with its message there", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, turn } = await runningLead(t);

  const result = await callTool(turn.input, "scuttle_thread_handoff", {
    targetEnvironmentId: bId,
    message: "Write the parser tests.",
  });
  expect(result).toMatchObject({
    state: "queued",
    threadId: lead.id,
    link: expect.stringContaining(`scuttle-thread://${bId}/${lead.id}`),
    messageQueued: true,
  });
  expect(laptop.thread(lead.id)?.environment).toBeUndefined();
  expect(turn.input.signal.aborted).toBe(false);

  turn.finish({ finalText: "Moving to the workstation." });
  await waitUntil(() => t.turnsOn(workstation, lead.id).length > 0);
  expect(t.turnsOn(workstation, lead.id)[0]!.input.prompt).toContain("Write the parser tests.");
  expect(t.turnsOn(laptop, lead.id)).toHaveLength(1);
  expect(laptop.thread(lead.id)).toMatchObject({
    environment: { id: bId },
    remoteThreadId: lead.id,
  });
  expect(workstation.thread(lead.id)?.activeSummary).toContain("ship the parser");
}, 20_000);

it("keeps the thread and its message here when the machine is not linked", async () => {
  await using t = await movedLeadHarness();
  const { lead, turn } = await runningLead(t);

  await expect(
    callTool(turn.input, "scuttle_thread_handoff", {
      targetEnvironmentId: "env_unknown",
      message: "Write the parser tests.",
    }),
  ).rejects.toThrow("not linked");
  expect(t.laptop.thread(lead.id)?.pendingEnvironmentMove).toBeUndefined();
  expect(listQueuedTurnsByThread(t.laptop.db, lead.id)).toEqual([]);
}, 20_000);

it("lets the last call decide the message, and drops it with a canceled move", async () => {
  await using t = await movedLeadHarness();
  const { laptop } = t;
  const { lead, turn } = await runningLead(t);
  const move = (args: object) =>
    callTool(turn.input, "scuttle_thread_handoff", { targetEnvironmentId: bId, ...args });
  const queued = () => listQueuedTurnsByThread(laptop.db, lead.id).map(({ prompt }) => prompt);

  await t.enqueue(laptop, lead.id, "From the user.");
  await move({});
  await move({ message: "Write the parser tests." });
  expect(queued()).toEqual(["From the user.", "Write the parser tests."]);
  await move({ message: "Write the parser tests.", targetCwd: "/tmp" });
  expect(queued()).toEqual(["From the user.", "Write the parser tests."]);

  const canceled = await move({ targetEnvironmentId: null, message: "Never mind." });
  expect(canceled).toMatchObject({ state: "cancelled", messageQueued: false });
  expect(queued()).toEqual(["From the user."]);
}, 20_000);
