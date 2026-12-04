import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { DelegateSeatsMcpInput } from "../../src/mcp/delegateTaskArgs.ts";
import { describeRoleModels } from "../../src/mcp/delegationModels.ts";
import { AttachmentService } from "../../src/services/AttachmentService.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const seat = (
  providerId: "claude" | "codex" | "antigravity",
  model: string,
  effort?: ModelSelection["effort"],
): ModelSelection => ({
  providerId: ProviderId.make(providerId),
  providerKind: providerId,
  model,
  ...(effort ? { effort } : {}),
});
const OPUS = seat("claude", "claude-opus-5-5", "high");
const SOL = seat("codex", "gpt-6.2-sol", "high");
const SONNET = seat("claude", "claude-sonnet-5-5", "high");
const GEMINI = seat("antigravity", "gemini-4-carbon");

describe("delegating to a panel or council", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  const fanOut = async (input: Partial<DelegateSeatsMcpInput> = {}) =>
    crew.mcp.delegateSeats(crew.captain, {
      title: "Review",
      brief: "Review the diff",
      role: "panel",
      ...input,
    });

  it("starts one worker per panel seat, each in its own worktree on the same issue", async () => {
    crew.useStack({ panel: [SOL, OPUS] });
    const issue = await crew.createIssue();
    const result = await fanOut({ issueId: issue.key, kind: "review" });

    expect(result).toMatchObject({ multiSeat: true, role: "panel" });
    expect(result.warnings).toBeUndefined();
    expect(result.delegations.map((d) => [d.title, d.model, d.effort, d.modelSource])).toEqual([
      ["Review (panel 1/2: gpt-6.2-sol)", "gpt-6.2-sol", "high", "role-tier"],
      ["Review (panel 2/2: claude-opus-5-5)", "claude-opus-5-5", "high", "role-tier"],
    ]);
    expect(result.links).toEqual(result.delegations.map((d) => d.link));
    for (const key of ["delegationId", "childThreadId", "key", "worktreePath", "branch"] as const)
      expect(new Set(result.delegations.map((d) => d[key])).size).toBe(2);
    expect(result.delegations.every((d) => d.issue?.key === issue.key)).toBe(true);
    expect(crew.workers().map((w) => [w.role, w.kind, w.status])).toEqual([
      ["panel", "review", "running"],
      ["panel", "review", "running"],
    ]);
  });

  it("sends the issue's images to every seat", async () => {
    crew.useStack({ panel: [SOL, OPUS] });
    const image = await crew.run(
      Effect.flatMap(AttachmentService, (attachments) =>
        attachments.saveUpload({
          name: "layout.png",
          mimeType: "image/png",
          bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]),
        }),
      ),
    );
    const issue = await crew.run(
      crew.agents.createIssue(crew.agent.id, { title: "Layout", attachmentIds: [image.id] }),
    );
    const result = await fanOut({ issueId: issue.id });
    expect(result.delegations).toHaveLength(2);
    for (const { childThreadId } of result.delegations) {
      const { turns } = await crew.run(crew.threads.getDetail(ThreadId.make(childThreadId)));
      expect(turns[0]?.attachments?.map(({ id }) => id)).toEqual([image.id]);
      expect(turns[0]?.userMessage).toContain(`${image.id}.png`);
    }
  });

  it("wakes the captain once, with every result, after all council seats settle", async () => {
    crew.useStack({ council: [OPUS, SOL, SONNET] });
    const issue = await crew.createIssue();
    const result = await fanOut({ role: "council", issueId: issue.id });
    expect(result.delegations).toHaveLength(3);

    crew.finish(OPUS.model);
    await until(() => crew.active() === 2);
    crew.fail(SOL.model);
    await until(() => crew.active() === 1);
    await Bun.sleep(80);
    expect(await crew.wakeups()).toHaveLength(0);
    expect(crew.issueState(issue.id)).toBe("in_progress");

    crew.finish(SONNET.model);
    await until(async () => (await crew.wakeups()).some((turn) => turn.status !== "running"));
    await Bun.sleep(80);
    expect(await crew.wakeups()).toHaveLength(1);
    expect(crew.issueState(issue.id)).toBe("in_review");
    expect(crew.workers().every((w) => w.parentNotifiedAt !== undefined)).toBe(true);
  });

  it("counts every seat as active before the first one runs", async () => {
    crew.useStack({ panel: [OPUS, SOL] });
    crew.finish(OPUS.model);
    const issue = await crew.createIssue();
    await fanOut({ issueId: issue.id });
    await until(() => crew.active() === 1);
    await Bun.sleep(80);
    expect(crew.issueState(issue.id)).toBe("in_progress");
    expect(await crew.wakeups()).toHaveLength(0);
  });

  it("rejects the whole call when Antigravity's terms forbid one seat", async () => {
    crew.useStack({ panel: [OPUS, GEMINI], council: [SOL, OPUS] });
    const call = fanOut();
    await expect(call).rejects.toThrow('Seat "panel 2/2: gemini-4-carbon"');
    await expect(call).rejects.toThrow("Antigravity Terms of Service");
    expect(crew.workers()).toEqual([]);
    expect((await fanOut({ role: "council" })).delegations).toHaveLength(2);
  });

  it("checks Antigravity seats by the stored provider, not the kind in the config", async () => {
    crew.useStack({ panel: [OPUS, { ...GEMINI, providerKind: "claude" }] });
    await expect(fanOut()).rejects.toThrow("Antigravity Terms of Service");
    expect(crew.workers()).toEqual([]);
  });

  it("skips a seat that cannot start and reports it", async () => {
    crew.db.exec("UPDATE provider_configs SET enabled = 0 WHERE id = 'codex'");
    const missing = { ...seat("claude", "x"), providerId: ProviderId.make("nowhere") };
    crew.useStack({ panel: [SOL, OPUS, missing] });
    const result = await fanOut();
    expect(result.delegations.map((d) => d.model)).toEqual([OPUS.model]);
    expect(result.warnings?.map((w) => w.code)).toEqual(["seat_failed", "seat_failed"]);
    expect(result.warnings?.[0]?.message).toMatch(
      /^Seat "panel 1\/3: gpt-6.2-sol" .* is disabled\./,
    );
    expect(result.warnings?.[1]?.message).toBe(
      'Seat "panel 3/3: x" did not start: Provider "nowhere" was not found.',
    );
  });

  it("fails when no seat can start", async () => {
    crew.db.exec("UPDATE provider_configs SET enabled = 0 WHERE id = 'codex'");
    crew.useStack({ panel: [SOL, { ...SOL, effort: "low" }] });
    await expect(fanOut()).rejects.toThrow("No panel seat could start");
    expect(crew.workers()).toEqual([]);
  });

  it("keeps the other seats when one worktree cannot be created", async () => {
    crew.useStack({ panel: [SOL, OPUS] });
    const first = await fanOut({ headBranch: "review/a" });
    expect(first.delegations.map((d) => d.branch)).toEqual(["review/a-seat-1", "review/a-seat-2"]);
    crew.useStack({ panel: [SOL, OPUS, SONNET] });
    const second = await fanOut({ headBranch: "review/a" });
    expect(second.delegations.map((d) => d.model)).toEqual([SONNET.model]);
    expect(second.warnings?.map((w) => w.code)).toEqual(["seat_failed", "seat_failed"]);
  });

  it("falls back to one reviewer, with a warning, when no seats are configured", async () => {
    crew.useStack({ large: SOL });
    const result = await fanOut({ role: "council", effort: "low" });
    expect(result.delegations.map((d) => [d.model, d.effort, d.title])).toEqual([
      [SOL.model, "low", "Review (council 1/1: gpt-6.2-sol)"],
    ]);
    expect(result.warnings?.map((w) => w.code)).toEqual(["single_seat"]);
    expect(result.warnings?.[0]?.message).toContain('Role "council" has no seats configured');
  });

  it("falls back to the captain's own model when the stack is empty", async () => {
    crew.useStack({});
    const result = await fanOut();
    expect(result.delegations).toMatchObject([
      { model: crew.agent.modelSelection.model, modelSource: "agent-default" },
    ]);
    expect(result.warnings?.map((w) => w.code)).toEqual(["single_seat"]);
  });

  it("runs one worker on the captain's own model when the model stack is off", async () => {
    const result = await fanOut();
    expect(result.delegations).toMatchObject([
      { model: crew.agent.modelSelection.model, modelSource: "model-stack-off" },
    ]);
    expect(result.warnings?.[0]?.message).toContain("Settings → Model stack");
  });

  it("warns that a one-seat panel is not independent", async () => {
    crew.useStack({ panel: [OPUS] });
    const result = await fanOut();
    expect(result.delegations).toHaveLength(1);
    expect(result.warnings?.[0]?.message).toContain("only one seat configured");
  });

  it("fans out from a plain thread too, with an effort override on every seat", async () => {
    crew.useStack({ panel: [SOL, OPUS] });
    const thread = await crew.run(
      crew.threads.createIdle({
        projectId: crew.project.id,
        title: "Plain",
        runtime: "local",
        branch: "main",
        modelSelection: OPUS,
      }),
    );
    const { agentId: _agentId, ...plain } = crew.captain;
    const result = await crew.mcp.delegateSeats(
      { ...plain, threadId: ThreadId.make(thread.id) },
      { title: "Review", brief: "Review it", role: "panel", effort: "low" },
    );
    expect(result.delegations.map((d) => d.effort)).toEqual(["low", "low"]);
    expect(crew.workers()).toEqual([]);
  });

  it("runs one worker in the normal shape when the call names a model", async () => {
    crew.useStack({ panel: [SOL, OPUS] });
    const result = await crew.mcp.delegateTask(crew.captain, {
      title: "Review",
      brief: "Review it",
      role: "panel",
      providerId: "claude",
      model: SONNET.model,
    });
    expect(result).toMatchObject({ title: "Review", model: SONNET.model, status: "running" });
    expect(result.warnings?.map((w) => w.code)).toContain("single_seat");
    expect("multiSeat" in result).toBe(false);
  });

  it("points callers without fan-out at the MCP tool", async () => {
    crew.useStack({ panel: [SOL, OPUS] });
    const call = crew.run(
      crew.agents.delegateTask(crew.agent.id, {
        role: "panel",
        kind: "task",
        title: "Review",
        brief: "Review it",
      }),
    );
    await expect(call).rejects.toThrow("scuttle_delegate_task");
    expect(crew.workers()).toEqual([]);
  });

  it("lists the configured seats in the role models", () => {
    crew.useStack({ panel: [SOL, OPUS] });
    const { configured } = describeRoleModels(crew.db, crew.captain);
    expect(configured).toMatchObject({ panel: { seats: [SOL, OPUS], source: "global" } });
    expect(configured).not.toHaveProperty("council");
  });
});
