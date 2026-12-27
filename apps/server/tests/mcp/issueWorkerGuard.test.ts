import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { AgentIssue } from "@scuttle/contracts";
import { AgentDelegationId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { GitService } from "../../src/services/GitService.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const decodeStarted = Schema.decodeUnknownSync(
  Schema.Struct({
    delegationId: AgentDelegationId,
    childThreadId: ThreadId,
    key: Schema.String,
    title: Schema.String,
    status: Schema.String,
    link: Schema.String,
    existing: Schema.optionalKey(Schema.Boolean),
    note: Schema.optionalKey(Schema.String),
  }),
);

describe("dispatching for an issue that already has a worker", () => {
  let crew: CrewHarness;
  let issue: AgentIssue;
  beforeEach(async () => {
    crew = await makeCrewHarness({}, { projectKind: "plain-folder" });
    issue = await crew.createIssue();
  });
  afterEach(() => crew.dispose());

  const call = (args: Record<string, unknown>, session = crew.captain) =>
    executeMcpTool(
      "scuttle_delegate_task",
      { brief: `Do ${String(args.title)}`, role: "small", runtime: "local", ...args },
      session,
      crew.mcp,
    );
  const delegate = async (args: Record<string, unknown>, session = crew.captain) =>
    decodeStarted(await call({ issueId: issue.key, ...args }, session));

  it("returns the running worker, though the new title and brief are worded differently", async () => {
    const first = await delegate({ title: "Fix the crash" });
    const second = await delegate({ title: "Stop it crashing", issueId: issue.id });

    expect(second).toMatchObject({
      existing: true,
      delegationId: first.delegationId,
      key: first.key,
      title: "Fix the crash",
      status: "running",
      link: first.link,
    });
    expect(second.note).toContain("allowSecondWorker: true");
    expect(crew.workers()).toHaveLength(1);
  });

  it("starts one worker for two dispatches at the same moment", async () => {
    const results = await Promise.all([delegate({ title: "One" }), delegate({ title: "Two" })]);

    expect(results.map((result) => result.existing)).toEqual([undefined, true]);
    expect(results[1]?.delegationId).toBe(results[0]!.delegationId);
    expect(crew.workers()).toHaveLength(1);
  });

  it("starts the first dispatch even when reading its branch takes longest", async () => {
    const git = await crew.run(Effect.service(GitService));
    const reads = spyOn(git, "currentBranch")
      .mockImplementation(() => Effect.succeed("main"))
      .mockImplementationOnce(() => Effect.succeed("main").pipe(Effect.delay("100 millis")));

    const [first, second] = await Promise.all([
      delegate({ title: "One" }),
      delegate({ title: "Two" }),
    ]);

    expect(reads).toHaveBeenCalled();
    expect(first.existing).toBeUndefined();
    expect(second).toMatchObject({ existing: true, title: "One" });
  });

  it("returns a queued worker", async () => {
    await crew.run(crew.watcher.updateSettings(1));
    await call({ title: "Busy" });
    const first = await delegate({ title: "One" });

    expect(first.status).toBe("queued");
    expect(await delegate({ title: "Two" })).toMatchObject({
      existing: true,
      delegationId: first.delegationId,
      status: "queued",
    });
  });

  it("starts a second worker on purpose, even with the same title and brief", async () => {
    const first = await delegate({ title: "One" });
    const second = await delegate({ title: "One", allowSecondWorker: true });

    expect(second.existing).toBeUndefined();
    expect(second.delegationId).not.toBe(first.delegationId);
  });

  it("lets reviewers and every panel seat join without the argument", async () => {
    const seat = (model: string) => ({
      providerId: ProviderId.make("claude"),
      providerKind: "claude" as const,
      model,
    });
    crew.useStack({ panel: [seat("one"), seat("two")] });
    await delegate({ title: "Build" });

    expect((await delegate({ title: "Review", role: "review" })).existing).toBeUndefined();
    await call({ title: "Panel", role: "panel", issueId: issue.key });

    expect(crew.workers()).toHaveLength(4);
    expect(new Set(crew.workers().map((worker) => worker.issueId))).toEqual(new Set([issue.id]));
  });

  it("starts a new worker once the earlier one settled", async () => {
    const first = await delegate({ title: "One" });
    crew.finish("One");
    await until(() => crew.active() === 0);

    const second = await delegate({ title: "Two" });

    expect(second.existing).toBeUndefined();
    expect(second.delegationId).not.toBe(first.delegationId);
  });

  it("starts the next dispatch when the one before it failed to start", async () => {
    const [failed, started] = await Promise.allSettled([
      delegate({ title: "One", headBranch: "needs-a-worktree" }),
      delegate({ title: "Two" }),
    ]);

    expect(failed.status).toBe("rejected");
    expect(started).toMatchObject({ status: "fulfilled", value: { title: "Two" } });
    expect(crew.workers()).toHaveLength(1);
  });

  it("lets a worker split up its own issue, but not twice", async () => {
    const lead = await delegate({ title: "Lead" });
    const session = {
      ...crew.captain,
      threadId: lead.childThreadId,
      delegationId: lead.delegationId,
    };

    const helper = await delegate({ title: "Helper" }, session);
    const repeat = await delegate({ title: "Helper again" }, session);

    expect(helper.existing).toBeUndefined();
    expect(repeat).toMatchObject({ existing: true, delegationId: helper.delegationId });
  });

  it("applies to the service behind the REST route, and names the way ahead", async () => {
    const { key } = await delegate({ title: "One" });
    const request = {
      title: "Two",
      brief: "Do two",
      role: "medium",
      kind: "task",
      runtime: "local",
      issueId: issue.id,
    } as const;

    const refused = crew.run(crew.agents.delegateTask(crew.agent.id, request));
    await expect(refused).rejects.toMatchObject({
      reason: "conflict",
      message: expect.stringMatching(new RegExp(`${key}.*One is already running.*${issue.key}`)),
    });

    const allowed = await crew.run(
      crew.agents.delegateTask(crew.agent.id, { ...request, allowSecondWorker: true }),
    );
    expect(allowed.status).toBe("running");
  });
});
