import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import type { TurnOrigin } from "@scuttle/contracts";
import { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { DISMISSED_OPTION_ID } from "../../src/services/threadApprovals.ts";
import { type CrewHarness, makeCrewHarness } from "../support/crewHarness.ts";
import { makeQueueHarness, type QueueHarness } from "../support/queueHarness.ts";
import { waitUntil } from "../support/wait.ts";

const card = (question: string) => ({
  questions: [{ id: "pick", question, options: [{ label: "Yes" }, { label: "No" }] }],
});

let env: QueueHarness;
let runs: Array<{ readonly prompt: string; readonly finish: () => void }>;

beforeEach(async () => {
  runs = [];
  spyOn(claudeAdapter, "runTurn").mockImplementation(async (input: HarnessTurnInput) => {
    const gate = Promise.withResolvers<void>();
    runs.push({ prompt: input.prompt, finish: gate.resolve });
    input.signal.addEventListener("abort", () => gate.resolve(), { once: true });
    await gate.promise;
    return input.signal.aborted ? { interrupted: true } : { finalText: "Ok." };
  });
  env = await makeQueueHarness();
});

afterEach(async () => {
  await env.dispose();
  mock.restore();
});

const send = (prompt: string, origin: TurnOrigin = "user") =>
  env.run(env.threads.dispatchTurn(env.thread.id, { prompt }, { origin }));

const queue = (prompt: string) =>
  env.run(env.threads.dispatchTurn(env.thread.id, { prompt, mode: "queue" }));

const runCount = (count: number) => waitUntil(() => runs.length === count);

const ask = async (question: string) => {
  const result = await env.run(env.threads.askUser(env.thread.id, card(question)));
  expect(result).toMatchObject({ status: "asked" });
  const status = env.status();
  if (status?.kind !== "needs-input") throw new Error("The question is not open.");
  return status.approvalId;
};

const answer = (approvalId: ApprovalId, pick: string) =>
  env.run(env.threads.respondApproval(env.thread.id, approvalId, { answers: { pick } }));

const dismiss = (approvalId: ApprovalId) =>
  env.run(
    env.threads.respondApproval(env.thread.id, approvalId, {
      optionId: DISMISSED_OPTION_ID,
      dismissed: true,
    }),
  );

const finish = async (run: number) => {
  runs[run]?.finish();
  await waitUntil(async () => (await env.turns())[run]?.status === "completed");
};

const askAndEndTurn = async (...questions: ReadonlyArray<string>) => {
  await send("Start");
  await runCount(1);
  const ids: ApprovalId[] = [];
  for (const question of questions) ids.push(await ask(question));
  await finish(0);
  expect(env.status()).toMatchObject({ kind: "needs-input", turnEnded: true });
  return ids;
};

const messages = async () => (await env.turns()).map((turn) => turn.userMessage);

describe("a question that outlives its turn", () => {
  it("queues an answer given during the turn and sends it when the turn ends", async () => {
    await send("Start");
    await runCount(1);
    const id = await ask("Ship it?");
    expect(env.status()).toEqual({ kind: "needs-input", approvalId: id });

    await answer(id, "Yes");
    expect(env.status()?.kind).toBe("running");
    expect(env.queued().map((item) => item.prompt)).toEqual(["Ship it?\nYes"]);
    expect(runs).toHaveLength(1);

    runs[0]?.finish();
    await runCount(2);
    expect(await messages()).toEqual(["Start", "Ship it?\nYes"]);
    expect(env.queued()).toEqual([]);
  });

  it("waits for every open card and sends the answers as one message", async () => {
    const [first, second] = await askAndEndTurn("Ship it?", "Tell the team?");
    await answer(second!, "No");
    expect(env.status()).toEqual({ kind: "needs-input", approvalId: first!, turnEnded: true });
    expect(runs).toHaveLength(1);

    await answer(first!, "Yes");
    await runCount(2);
    expect(await messages()).toEqual(["Start", "Ship it?\nYes\n\nTell the team?\nNo"]);
  });

  it("starts nothing when the card is dismissed", async () => {
    const [id] = await askAndEndTurn("Ship it?");
    await dismiss(id!);
    expect(env.status()).toEqual({ kind: "idle" });
    expect(env.queued()).toEqual([]);
    expect(runs).toHaveLength(1);
  });

  it("reports a dismissed card next to an answered one", async () => {
    const [first, second] = await askAndEndTurn("Ship it?", "Tell the team?");
    await answer(first!, "Yes");
    await dismiss(second!);
    await runCount(2);
    expect(await messages()).toEqual(["Start", "Ship it?\nYes\n\nTell the team?\nSkipped"]);
  });

  it("closes when the user writes instead, and keeps the answers they already gave", async () => {
    const [first, second] = await askAndEndTurn("Ship it?", "Tell the team?");
    await answer(first!, "Yes");
    await send("Never mind the team");
    await runCount(2);
    const approvals = (await env.turns())[0]?.approvals;
    expect(approvals?.find((approval) => approval.id === second)?.dismissed).toBe(true);
    expect(env.status()?.kind).toBe("running");

    runs[1]?.finish();
    await runCount(3);
    expect((await messages()).slice(1)).toEqual(["Never mind the team", "Ship it?\nYes"]);
  });

  it("stays open while a turn the user did not send runs", async () => {
    const [id] = await askAndEndTurn("Ship it?");
    await send("A worker reported back", "system");
    await runCount(2);
    await finish(1);
    expect(env.status()).toEqual({ kind: "needs-input", approvalId: id!, turnEnded: true });

    await answer(id!, "No");
    await runCount(3);
    expect((await messages()).at(-1)).toBe("Ship it?\nNo");
  });

  it("holds a message queued during the turn until the question is answered", async () => {
    await send("Start");
    await runCount(1);
    await queue("Then run the tests");
    const id = await ask("Ship it?");
    await finish(0);
    expect(env.status()).toEqual({ kind: "needs-input", approvalId: id, turnEnded: true });
    expect(env.queued().map((item) => item.prompt)).toEqual(["Then run the tests"]);

    await answer(id, "Yes");
    await runCount(2);
    runs[1]?.finish();
    await runCount(3);
    expect((await messages()).slice(1)).toEqual(["Ship it?\nYes", "Then run the tests"]);
  });

  it("holds a message queued after the turn, and sends it when the card is dismissed", async () => {
    const [id] = await askAndEndTurn("Ship it?");
    expect(await queue("Then run the tests")).toMatchObject({ kind: "queued" });
    expect(env.status()).toEqual({ kind: "needs-input", approvalId: id!, turnEnded: true });

    await dismiss(id!);
    await runCount(2);
    expect((await messages()).at(-1)).toBe("Then run the tests");
  });

  it("lets other turns pass a held message", async () => {
    const [id] = await askAndEndTurn("Ship it?");
    await queue("Then run the tests");
    await send("A worker reported back", "system");
    await runCount(2);
    await finish(1);
    expect(env.status()).toEqual({ kind: "needs-input", approvalId: id!, turnEnded: true });
    expect(env.queued().map((item) => item.prompt)).toEqual(["Then run the tests"]);
  });

  it("closes when the user sends a held message right away", async () => {
    const [id] = await askAndEndTurn("Ship it?");
    await queue("Then run the tests");
    await env.run(env.threads.promoteQueuedTurn(env.thread.id, env.queued()[0]!.id));
    await runCount(2);
    const approvals = (await env.turns())[0]?.approvals;
    expect(approvals?.find((approval) => approval.id === id)?.dismissed).toBe(true);
    await finish(1);
    expect(env.status()).toEqual({ kind: "idle" });
  });

  it("keeps the answers queued when the provider cannot start", async () => {
    const [id] = await askAndEndTurn("Ship it?");
    env.setProviderEnabled(false);
    await answer(id!, "Yes");
    await waitUntil(() => env.status()?.kind === "error");
    expect(env.queued().map((item) => item.prompt)).toEqual(["Ship it?\nYes"]);
  });

  it("rejects an answer to a question that is not open", async () => {
    const [id] = await askAndEndTurn("Ship it?");
    await dismiss(id!);
    await expect(answer(id!, "Yes")).rejects.toThrow();
    await expect(answer(ApprovalId.make("unknown"), "Yes")).rejects.toThrow();
    expect(runs).toHaveLength(1);
  });
});

describe("a worker's question", () => {
  let crew: CrewHarness;
  let threadId: ThreadId;
  beforeEach(async () => {
    crew = await makeCrewHarness({}, { projectKind: "plain-folder" });
    threadId = ThreadId.make((await crew.delegate("panel")).childThreadId);
    await crew.started("panel");
  });
  afterEach(() => crew.dispose());

  const status = async () => (await crew.run(crew.threads.getDetail(threadId))).thread.status;
  const openApproval = async () => {
    const current = await status();
    if (current.kind !== "needs-input") throw new Error("The question is not open.");
    return current.approvalId;
  };

  it("holds the call until the user answers", async () => {
    const result = crew.run(crew.threads.askUser(threadId, card("Ship it?")));
    await waitUntil(async () => (await status()).kind === "needs-input");
    await crew.run(
      crew.threads.respondApproval(threadId, await openApproval(), { answers: { pick: "Yes" } }),
    );
    expect(await result).toEqual({ answered: true, dismissed: false, answers: { pick: "Yes" } });
    expect((await status()).kind).toBe("running");
  });

  it("closes the card once the caller stops waiting", async () => {
    const caller = new AbortController();
    const result = crew.run(
      crew.threads.askUser(threadId, card("Ship it?"), { signal: caller.signal }),
    );
    await waitUntil(async () => (await status()).kind === "needs-input");
    caller.abort();
    expect(await result).toEqual({ answered: false, dismissed: true, answers: {} });
    const { thread, turns } = await crew.run(crew.threads.getDetail(threadId));
    expect(thread.status.kind).toBe("running");
    expect(turns[0]?.approvals[0]).toMatchObject({ status: "resolved", dismissed: true });
  });
});
