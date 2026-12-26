import { expect, it } from "bun:test";
import {
  readDelegationByDelegationId,
  readPendingThreadQuestionForDelegation,
} from "../../src/services/agent/agentWorkStore.ts";
import { readRemoteDelegationById } from "../../src/services/environment/remote/remoteDelegationStore.ts";
import { readRemoteMirror } from "../../src/services/environment/remote/remoteMirror.ts";
import { waitUntil } from "../support/wait.ts";
import { askPermission, callTool, HOLD, movedLeadHarness } from "./movedLeadHarness.ts";
import { aId, bId } from "./twoServerHarness.ts";

const settled = () => Bun.sleep(600);

it("moves a lead right away while its worker runs, and the worker's result wakes it there once", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId, childThreadId, turn } = await t.leadWithWorker(laptop);

  const moved = await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  expect(moved).toMatchObject({ status: 200, body: { kind: "moved" } });
  expect(laptop.thread(lead.id)).toMatchObject({
    environment: { id: bId },
    remoteThreadId: lead.id,
  });
  expect(workstation.thread(lead.id)?.environment).toBeUndefined();
  expect(workstation.thread(lead.id)?.activeSummary).toContain("Fix the lexer");
  expect(turn.input.signal.aborted).toBe(false);
  expect(readRemoteDelegationById(workstation.db, delegationId)).toMatchObject({
    status: "running",
    childThreadId,
    remote: { environment: { id: aId, name: "laptop" } },
  });

  turn.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(workstation, lead.id).length > 0);
  await settled();
  expect(t.wakeups(workstation, lead.id)).toHaveLength(1);
  expect(t.wakeups(laptop, lead.id)).toHaveLength(0);
  expect(readRemoteDelegationById(workstation.db, delegationId)).toMatchObject({
    status: "completed",
    resultSummary: "Lexer fixed.",
  });
}, 20_000);

it("carries a worker's question to the moved lead and the answer back", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId, turn } = await t.leadWithWorker(laptop);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });

  const answer = callTool(turn.input, "scuttle_ask_parent", { question: "Keep tabs?" });
  await waitUntil(() =>
    t.turnsOn(workstation, lead.id).some(({ input }) => input.prompt.includes("Keep tabs?")),
  );
  const asked = t.turnsOn(workstation, lead.id).at(-1)!;
  await callTool(asked.input, "scuttle_task_answer", { delegationId, answer: "Yes" });

  expect(await answer).toMatchObject({ status: "answered", answer: "Yes" });
  expect(readPendingThreadQuestionForDelegation(workstation.db, delegationId)).toBeNull();
  expect(
    t.turnsOn(laptop, lead.id).filter(({ input }) => input.prompt.includes("Keep tabs?")),
  ).toHaveLength(0);
}, 20_000);

it("wakes the moved lead for a worker's permission prompt and lets it answer", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId, turn } = await t.leadWithWorker(laptop, { runtimeMode: "auto" });
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });

  const decision = askPermission(turn.input, "Push to main");
  await waitUntil(() => t.wakeups(workstation, lead.id).length > 0);
  const woken = t.wakeups(workstation, lead.id)[0]!;
  const approvalId = /"approvalId":"([^"]+)"/.exec(woken.input.prompt)?.[1];
  await callTool(woken.input, "scuttle_task_approve", {
    delegationId,
    approvalId,
    decision: "allow",
  });

  expect(await decision).toBe("allow");
  expect(t.wakeups(laptop, lead.id)).toHaveLength(0);
}, 20_000);

it("lets the user answer a worker's permission prompt from the lead's new machine", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId, childThreadId, turn } = await t.leadWithWorker(laptop, {
    runtimeMode: "approval-required",
  });
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });

  const decision = askPermission(turn.input, "Push to main");
  const approvals = () => readRemoteMirror(workstation.db, delegationId)?.approvals ?? [];
  await waitUntil(() => approvals().length > 0);
  const answered = await workstation.post(
    `/api/threads/${childThreadId}/approvals/${approvals()[0]!.id}`,
    { optionId: "deny" },
  );

  expect(answered.status).toBe(204);
  expect(await decision).toBe("deny");
  await waitUntil(() => approvals().length === 0);
}, 20_000);

it("reads, messages, steers and cancels workers from the new machine", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId, childThreadId, turn } = await t.leadWithWorker(laptop);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  const { input: session } = await t.leadTurn(workstation, lead.id);

  expect(await callTool(session, "scuttle_task_status", { delegationId })).toMatchObject({
    status: "running",
    sync: { kind: "live" },
  });
  const message = `${HOLD}: also cover comments`;
  expect(await callTool(session, "scuttle_task_message", { delegationId, message })).toMatchObject({
    delivery: "queued",
  });
  turn.finish({ finalText: "First part." });
  await waitUntil(() => t.turnsOn(laptop, childThreadId).length === 2);

  await callTool(session, "scuttle_task_steer", { delegationId, message: `${HOLD}: skip docs` });
  await waitUntil(() =>
    t.turnsOn(laptop, childThreadId).some(({ input }) => input.prompt.includes("skip docs")),
  );

  expect(await callTool(session, "scuttle_task_cancel", { delegationId })).toMatchObject({
    status: "canceled",
  });
  await waitUntil(() => t.turnsOn(laptop, childThreadId).at(-1)!.input.signal.aborted);
}, 20_000);

it("tells the lead its workers are unreachable while their machine is off, then catches up", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId } = await t.leadWithWorker(laptop);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  const { input: session } = await t.leadTurn(workstation, lead.id);
  const sync = () => readRemoteMirror(workstation.db, delegationId)?.sync;
  await waitUntil(() => sync()?.kind === "live");

  await laptop.stop();
  await waitUntil(() => sync()?.kind === "stale", 15_000);
  expect(await callTool(session, "scuttle_task_status", { delegationId })).toMatchObject({
    status: "running",
    sync: { kind: "stale", reason: "offline" },
  });
  expect(t.wakeups(workstation, lead.id)).toHaveLength(0);

  await laptop.start();
  await waitUntil(() => sync()?.kind === "live", 10_000);
}, 40_000);

it("delivers a result once when both machines restart around it", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId, turn } = await t.leadWithWorker(laptop);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  await workstation.stop();
  turn.finish({ finalText: "Finished while you were away." });
  await settled();

  await laptop.restart();
  await workstation.start();
  await waitUntil(() => t.wakeups(workstation, lead.id).length > 0, 10_000);
  await workstation.restart();
  await settled();
  await settled();

  expect(t.wakeups(workstation, lead.id)).toHaveLength(0);
  expect(readRemoteDelegationById(workstation.db, delegationId)?.resultSummary).toBe(
    "Finished while you were away.",
  );
  expect(
    workstation.db
      .query(
        "SELECT COUNT(*) AS n FROM turns WHERE thread_id = ? AND user_message LIKE '%Scuttle woke you:%'",
      )
      .get(lead.id),
  ).toEqual({ n: 1 });
}, 40_000);

it("brings a lead back with its latest work, and its worker reports at home again", async () => {
  await using t = await movedLeadHarness();
  const { laptop, workstation } = t;
  const { lead, delegationId, turn } = await t.leadWithWorker(laptop);
  await t.move(laptop, lead.id, { targetEnvironmentId: bId });
  await t.leadTurn(workstation, lead.id, "Added on the workstation");
  await waitUntil(() => t.isIdle(workstation, lead.id));

  const back = await t.move(laptop, lead.id, { targetEnvironmentId: null });
  expect(back).toMatchObject({ status: 200, body: { kind: "moved" } });
  expect(laptop.thread(lead.id)?.environment).toBeUndefined();
  expect(workstation.thread(lead.id)?.environment?.id).toBe(aId);
  expect(readDelegationByDelegationId(laptop.db, delegationId)?.remote).toBeUndefined();
  expect(readDelegationByDelegationId(workstation.db, delegationId)).toBeNull();
  expect(
    laptop.db
      .query("SELECT 1 FROM turns WHERE thread_id = ? AND user_message = ?")
      .get(lead.id, "Added on the workstation"),
  ).not.toBeNull();

  turn.finish({ finalText: "Lexer fixed." });
  await waitUntil(() => t.wakeups(laptop, lead.id).length > 0);
  await settled();
  expect(t.wakeups(laptop, lead.id)).toHaveLength(1);
  expect(t.wakeups(workstation, lead.id)).toHaveLength(0);
}, 20_000);
