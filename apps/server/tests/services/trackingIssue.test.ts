import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { AgentDelegationId, ProviderId } from "@scuttle/shared/ids";
import { listIssues } from "../../src/services/agent/agentIssueStore.ts";
import {
  TRACKING_DESCRIPTION_LIMIT,
  trackingDescription,
} from "../../src/services/agent/agentTrackingIssue.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const PR_URL = "https://github.com/acme/crew/pull/42";

describe("the tracking issue of a captain's worker", () => {
  let crew: CrewHarness;

  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  const issues = () => listIssues(crew.db, crew.agent.id);
  const delegate = (title: string, extra: { readonly issueId?: string } = {}) =>
    crew.mcp.delegateTask(crew.captain, {
      title,
      brief: `## Goal\n\nDo ${title}.`,
      role: "small",
      runtime: "local",
      ...extra,
    });

  it("is created when the captain delegates without an issueId", async () => {
    const result = await delegate("Fix login");

    const [issue] = issues();
    expect(issues()).toHaveLength(1);
    expect(issue).toMatchObject({
      title: "Fix login",
      description: "## Goal\n\nDo Fix login.",
      state: "in_progress",
      assignee: { kind: "agent", agentId: crew.agent.id },
      createdBy: "agent",
      assignedThreadId: result.childThreadId,
    });
    expect(crew.workers()[0]?.issueId).toBe(issue!.id);
    expect(result.key).not.toBe(issue!.key);
    expect(result.issue).toEqual({
      key: issue!.key,
      state: "in_progress",
      assignee: "self",
      link: issue!.link!,
    });
    await crew.started("Fix login");
    const prompt = crew.prompts.find((p) => p.includes("Task (task): Fix login"));
    expect(prompt).toContain(`## Tracking Issue (${issue!.key})`);
    expect(prompt).not.toContain("Description:");
  });

  it("is not created when an issueId is passed", async () => {
    const existing = await crew.createIssue();
    const result = await delegate("Fix login", { issueId: existing.key });

    expect(issues().map((issue) => issue.id)).toEqual([existing.id]);
    expect(result.issue?.key).toBe(existing.key);
    expect(crew.issueState(existing.id)).toBe("in_progress");
  });

  it("is shared by every seat of a panel round", async () => {
    const seat = (providerId: "claude" | "codex", model: string) => ({
      providerId: ProviderId.make(providerId),
      providerKind: providerId,
      model,
    });
    crew.useStack({ panel: [seat("codex", "gpt-6.2-sol"), seat("claude", "claude-opus-5-5")] });
    const result = await crew.mcp.delegateSeats(crew.captain, {
      title: "Review",
      brief: "Review the diff",
      role: "panel",
    });

    expect(result.delegations).toHaveLength(2);
    expect(issues()).toHaveLength(1);
    expect(issues()[0]?.title).toBe("Review");
    expect(new Set(crew.workers().map((worker) => worker.issueId))).toEqual(
      new Set([issues()[0]!.id]),
    );
    expect(result.delegations.every((d) => d.issue?.key === issues()[0]!.key)).toBe(true);
    expect(new Set([issues()[0]!.key, ...result.delegations.map((d) => d.key)]).size).toBe(3);
  });

  it("gets the PR the worker reports and moves to in_review", async () => {
    await delegate("Ship it");
    crew.finish("Ship it", `Opened ${PR_URL}.`);
    await until(() => crew.active() === 0);

    expect(issues()[0]).toMatchObject({ state: "in_review", prUrl: PR_URL, prNumber: 42 });
  });

  it("needs you when its worker fails", async () => {
    await delegate("Crash");
    crew.fail("Crash");
    await until(() => crew.active() === 0);

    expect(issues()[0]?.state).toBe("needs_you");
  });

  it("returns to todo when its worker is canceled", async () => {
    const result = await delegate("Stop me");
    await crew.run(crew.agents.cancelDelegationById(AgentDelegationId.make(result.delegationId)));

    expect(issues()[0]?.state).toBe("todo");
  });

  it("is not created for a worker's own helpers", async () => {
    const parent = await delegate("Lead");
    await crew.mcp.delegateTask(
      { ...crew.captain, threadId: parent.childThreadId },
      { title: "Scout", brief: "Look around", role: "small", runtime: "local" },
    );

    expect(crew.workers()).toHaveLength(1);
    expect(issues()).toHaveLength(1);
    expect(issues()[0]?.title).toBe("Lead");
  });
});

describe("a tracking issue description", () => {
  it("keeps a short brief as written", () => {
    expect(trackingDescription("  **Do** the thing\n")).toBe("**Do** the thing");
  });

  it("trims a long brief", () => {
    const description = trackingDescription("x".repeat(TRACKING_DESCRIPTION_LIMIT + 500));
    expect(description.length).toBeLessThan(TRACKING_DESCRIPTION_LIMIT + 10);
    expect(description.endsWith("…")).toBe(true);
  });
});
