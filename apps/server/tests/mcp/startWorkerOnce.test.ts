import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { AgentDelegationId, ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const decodeStarted = Schema.decodeUnknownSync(
  Schema.Struct({
    delegationId: AgentDelegationId,
    key: Schema.String,
    status: Schema.String,
    existing: Schema.optionalKey(Schema.Boolean),
  }),
);
const task = { title: "Slide", brief: "Build the slide", role: "small", runtime: "local" };

describe("repeating scuttle_delegate_task", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  const call = (args: Record<string, unknown>) =>
    executeMcpTool("scuttle_delegate_task", args, crew.captain, crew.mcp);
  const delegate = async (args: Record<string, unknown> = task) => decodeStarted(await call(args));

  it("returns the running worker, marked as existing", async () => {
    const first = await delegate();
    const repeat = await delegate({ ...task, brief: `${task.brief}\n` });

    expect(first.existing).toBeUndefined();
    expect(repeat).toMatchObject({
      delegationId: first.delegationId,
      key: first.key,
      existing: true,
    });
    expect(crew.workers()).toHaveLength(1);
  });

  it("joins a dispatch that has not created its worker yet", async () => {
    const [first, repeat] = await Promise.all([delegate(), delegate()]);

    expect(repeat.delegationId).toBe(first.delegationId);
    expect([first.existing, repeat.existing]).toEqual([undefined, true]);
    expect(crew.workers()).toHaveLength(1);
  });

  it("returns a queued worker", async () => {
    await crew.run(crew.watcher.updateSettings(1));
    await delegate({ ...task, title: "Busy" });
    const first = await delegate();
    const repeat = await delegate();

    expect(first.status).toBe("queued");
    expect(repeat).toMatchObject({ delegationId: first.delegationId, status: "queued" });
  });

  it("starts another worker for a different brief or linked issue", async () => {
    const issues = [await crew.createIssue(), await crew.createIssue()];
    const ids = new Set<string>();
    for (const args of [
      task,
      { ...task, brief: "Build the other slide" },
      ...issues.map(({ key }) => ({ ...task, issueId: key })),
    ])
      ids.add((await delegate(args)).delegationId);

    expect(ids.size).toBe(4);
    expect((await delegate({ ...task, issueId: issues[1]!.key })).existing).toBe(true);
  });

  it("starts another worker once the first settled or was canceled", async () => {
    const first = await delegate();
    crew.finish(task.title);
    await until(() => crew.active() === 0);
    const second = await delegate({ ...task, title: "Slide two" });
    await crew.run(crew.agents.cancelDelegationById(second.delegationId, "Not needed"));

    expect((await delegate()).delegationId).not.toBe(first.delegationId);
    expect((await delegate({ ...task, title: "Slide two" })).delegationId).not.toBe(
      second.delegationId,
    );
  });

  it("starts another worker after the repeat window", async () => {
    const first = await delegate();
    crew.db.run("UPDATE agent_delegations SET created_at = '2026-01-01T00:00:00.000Z'");

    expect((await delegate()).delegationId).not.toBe(first.delegationId);
  });

  it("starts every panel seat, though they share a brief", async () => {
    const seat = (model: string) => ({
      providerId: ProviderId.make("claude"),
      providerKind: "claude" as const,
      model,
    });
    crew.useStack({ panel: [seat("one"), seat("two")] });
    await call({ ...task, role: "panel" });

    expect(crew.workers()).toHaveLength(2);
  });

  it("names a worker an interrupted turn started in the turn that replaces it", async () => {
    const release = crew.holdTurns();
    const send = (prompt: string) =>
      crew.run(crew.threads.sendTurn(crew.agent.primaryThreadId, { prompt }));
    await send("Build it");
    await until(() => crew.prompts.length === 1);
    const { key } = await delegate();
    await send("Use three variants");
    release();
    await until(() => crew.prompts.some((prompt) => prompt.endsWith("Use three variants")));

    const prompt = crew.prompts.find((text) => text.endsWith("Use three variants"));
    expect(prompt).toContain("- [running] [" + key + "](");
    expect(prompt).toContain(") Slide\n");
  });

  it("names a dispatch still in progress when the next turn starts", async () => {
    const gate = Promise.withResolvers<void>();
    const { delegateTask } = crew.agents;
    const spy = spyOn(crew.agents, "delegateTask").mockImplementation((...args) =>
      Effect.promise(() => gate.promise).pipe(Effect.andThen(delegateTask(...args))),
    );
    const started = delegate();
    await until(() => spy.mock.calls.length === 1);
    await crew.run(crew.threads.sendTurn(crew.agent.primaryThreadId, { prompt: "Status?" }));
    await until(() => crew.prompts.some((prompt) => prompt.endsWith("Status?")));
    gate.resolve();
    await started;

    expect(crew.prompts.find((text) => text.endsWith("Status?"))).toContain(
      "- [starting] Slide (no key yet)",
    );
  });
});
