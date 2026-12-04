import { afterEach, expect, it, spyOn } from "bun:test";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";
import { withoutTimestamp } from "../support/runtimeLogLines.ts";

let crew: CrewHarness | undefined;
let info: ReturnType<typeof watchLog> | undefined;

const watchLog = () => {
  const lines: string[] = [];
  const spy = spyOn(console, "info").mockImplementation((line: unknown) => {
    if (typeof line === "string") lines.push(withoutTimestamp(line));
  });

  return { lines, restore: () => spy.mockRestore() };
};

afterEach(async () => {
  try {
    await crew?.dispose();
  } finally {
    crew = undefined;
    info?.restore();
    info = undefined;
  }
});

it("logs Stop all, interrupted turns, and the bot wakeup", async () => {
  crew = await makeCrewHarness();
  info = watchLog();
  const { lines } = info;
  const worker = await crew.delegate("Private worker brief");
  await crew.started(worker.title);
  const [turn] = await crew.turns(worker.childThreadId);
  if (!turn) throw new Error("Expected a worker turn.");

  const threadId = crew.agent.primaryThreadId;
  await crew.run(crew.agents.stopWorkers(threadId));
  const { turns } = crew;
  await until(async () => (await turns()).some((turn) => turn.status === "completed"));

  expect(lines).toContain(
    `[scuttle] event=turn.started threadId=${worker.childThreadId} turnId=${turn.id}`,
  );
  expect(lines).toContain(
    `[scuttle] event=workers.stopped threadId=${threadId} stoppedCount=1 delegationIds=${worker.id}`,
  );
  expect(lines).toContainEqual(
    expect.stringMatching(
      new RegExp(
        `^\\[scuttle\\] event=turn.finished threadId=${worker.childThreadId} turnId=${turn.id} status=interrupted reason=aborted durationMs=\\d+$`,
      ),
    ),
  );
  expect(lines).toContain(
    `[scuttle] event=wakeup.queued threadId=${threadId} reason=all_workers_settled`,
  );
  expect(lines).toContain(`[scuttle] event=wakeup.sent threadId=${threadId} reason=stop_all`);
  expect(lines.join("\n")).not.toContain(worker.title);
});

it("logs approval resolution and turn completion with metadata only", async () => {
  crew = await makeCrewHarness();
  info = watchLog();
  const { lines } = info;
  const worker = await crew.delegate("Private prompt");
  await crew.started(worker.title);
  crew.emit(worker.title, {
    kind: "approval.requested",
    requestId: "provider-request",
    approvalKind: "permission",
    title: "Private approval",
    description: "Private description",
    options: [{ id: "allow", label: "Allow" }],
    resolve: () => crew?.finish(worker.title, "Private assistant reply"),
  });
  const [turn] = await crew.turns(worker.childThreadId);
  const approval = turn?.approvals[0];
  if (!turn || !approval) throw new Error("Expected a worker approval.");

  await crew.run(
    crew.threads.respondApproval(worker.childThreadId, approval.id, {
      optionId: "allow",
      customText: "Private response",
    }),
  );
  const { turns } = crew;
  await until(async () => (await turns(worker.childThreadId))[0]?.status === "completed");

  expect(lines).toContain(
    `[scuttle] event=approval.resolved threadId=${worker.childThreadId} approvalId=${approval.id} kind=permission outcome=allowed`,
  );
  expect(lines).toContainEqual(
    expect.stringMatching(
      new RegExp(
        `^\\[scuttle\\] event=turn.finished threadId=${worker.childThreadId} turnId=${turn.id} status=completed reason=completed durationMs=\\d+$`,
      ),
    ),
  );
  expect(lines.join("\n")).not.toContain("Private");
});
