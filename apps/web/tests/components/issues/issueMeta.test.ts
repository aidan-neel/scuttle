import { describe, expect, it } from "bun:test";
import type { AgentIssue } from "@scuttle/contracts";
import { AgentId, AgentIssueId } from "@scuttle/shared/ids";
import {
  filterIssues,
  getIssueHaystack,
  groupIssuesByState,
} from "../../../src/components/issues/issueMeta.ts";

const AGENT_A = AgentId.make("agent-a");
const AGENT_B = AgentId.make("agent-b");

const makeIssue = (overrides: Partial<AgentIssue> & { readonly id: string }): AgentIssue => ({
  id: AgentIssueId.make(overrides.id),
  agentId: overrides.agentId ?? AGENT_A,
  key: overrides.key ?? "SCUT-1",
  title: overrides.title ?? "Sample issue",
  description: overrides.description ?? "",
  state: overrides.state ?? "todo",
  priority: overrides.priority ?? "normal",
  assignee: overrides.assignee ?? { kind: "unassigned" },
  createdBy: overrides.createdBy ?? "user",
  labels: overrides.labels ?? [],
  createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
  updatedAt: overrides.updatedAt ?? "2026-01-01T00:00:00.000Z",
});

describe("issueMeta", () => {
  const sample: ReadonlyArray<AgentIssue> = [
    makeIssue({
      id: AgentIssueId.make("i-1"),
      key: "SCUT-1",
      title: "Needs user approval",
      state: "needs_you",
      priority: "urgent",
      assignee: { kind: "user" },
      createdBy: "agent",
    }),
    makeIssue({
      id: AgentIssueId.make("i-2"),
      key: "SCUT-2",
      title: "Refactor parser",
      state: "in_progress",
      priority: "low",
      assignee: { kind: "agent", agentId: AGENT_A },
      createdBy: "user",
    }),
    makeIssue({
      id: AgentIssueId.make("i-3"),
      key: "SCUT-3",
      agentId: AGENT_B,
      title: "Unassigned agent backlog",
      state: "backlog",
      priority: "high",
      assignee: { kind: "unassigned" },
      createdBy: "agent",
    }),
  ];

  it("only shows bot-created, bot-assigned work in For you after escalation", () => {
    const task = makeIssue({
      id: AgentIssueId.make("bot-task"),
      createdBy: "agent",
      assignee: { kind: "agent", agentId: AGENT_A },
    });
    const escalated = makeIssue({ ...task, id: AgentIssueId.make("blocked"), state: "needs_you" });
    expect(
      filterIssues([task, escalated], {
        preset: "for_you",
        query: "",
        agentId: null,
        priority: null,
      }),
    ).toEqual([escalated]);
  });

  it("filters by preset, agent, priority, and search query", () => {
    expect(
      filterIssues(sample, {
        preset: "assigned_to_me",
        query: "",
        agentId: null,
        priority: null,
      }).map((i) => i.id),
    ).toEqual([AgentIssueId.make("i-1")]);

    expect(
      filterIssues(sample, {
        preset: "agents",
        query: "",
        agentId: null,
        priority: null,
      }).map((i) => i.id),
    ).toEqual([AgentIssueId.make("i-2")]);

    expect(
      filterIssues(sample, {
        preset: "for_you",
        query: "",
        agentId: null,
        priority: null,
      }).map((i) => i.id),
    ).toEqual([AgentIssueId.make("i-1"), AgentIssueId.make("i-2")]);

    expect(
      filterIssues(sample, {
        preset: "all",
        query: "parser",
        agentId: AGENT_A,
        priority: "low",
      }).map((i) => i.id),
    ).toEqual([AgentIssueId.make("i-2")]);
  });

  it("groups issues by state and sorts by priority rank then updatedAt descending", () => {
    const unsorted: ReadonlyArray<AgentIssue> = [
      makeIssue({
        id: AgentIssueId.make("low-1"),
        state: "todo",
        priority: "low",
        updatedAt: "2026-01-05T00:00:00.000Z",
      }),
      makeIssue({
        id: AgentIssueId.make("urg-old"),
        state: "todo",
        priority: "urgent",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
      makeIssue({
        id: AgentIssueId.make("urg-new"),
        state: "todo",
        priority: "urgent",
        updatedAt: "2026-01-03T00:00:00.000Z",
      }),
      makeIssue({
        id: AgentIssueId.make("urg-mid"),
        state: "todo",
        priority: "urgent",
        updatedAt: "2026-01-02T00:00:00.000Z",
      }),
      makeIssue({
        id: AgentIssueId.make("high-1"),
        state: "todo",
        priority: "high",
        updatedAt: "2026-01-04T00:00:00.000Z",
      }),
    ];
    const grouped = groupIssuesByState(unsorted);
    expect(grouped.todo.map((i) => i.id)).toEqual([
      AgentIssueId.make("urg-new"),
      AgentIssueId.make("urg-mid"),
      AgentIssueId.make("urg-old"),
      AgentIssueId.make("high-1"),
      AgentIssueId.make("low-1"),
    ]);
  });

  it("caches lowercased issue haystacks per object reference", () => {
    let descriptionReads = 0;
    const issue: AgentIssue = {
      ...makeIssue({
        id: AgentIssueId.make("cache-1"),
        key: "SCUT-99",
        title: "Virtualize Board",
        labels: ["Perf", "UI"],
      }),
      get description() {
        descriptionReads += 1;
        return "Software Renderer Optimization";
      },
    };

    expect(getIssueHaystack(issue)).toBe(
      "scut-99 virtualize board software renderer optimization perf ui",
    );
    expect(descriptionReads).toBe(1);

    const matched = filterIssues([issue], {
      preset: "all",
      query: "OPTIMIZATION",
      agentId: null,
      priority: null,
    });
    expect(matched.map((i) => i.id)).toEqual([AgentIssueId.make("cache-1")]);
    expect(descriptionReads).toBe(1);

    const miss = filterIssues([issue], {
      preset: "all",
      query: "nonexistent",
      agentId: null,
      priority: null,
    });
    expect(miss).toEqual([]);
    expect(descriptionReads).toBe(1);
  });
});
