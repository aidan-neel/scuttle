import { describe, expect, test } from "bun:test";
import type { Agent } from "@scuttle/contracts";
import { AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { orderAgents } from "../../../src/components/shell/AgentList.tsx";

const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-opus-5-5",
  effort: "high" as const,
};

const makeAgent = (overrides: Partial<Agent> & { readonly name: string }): Agent => ({
  id: AgentId.make(`agent-${overrides.name.toLowerCase()}`),
  kind: "lead",
  projectId: ProjectId.make("proj-1"),
  projectName: "scuttle",
  projectPath: "/tmp/scuttle",
  purpose: "Checks builds",
  primaryThreadId: ThreadId.make(`thread-${overrides.name.toLowerCase()}`),
  runtime: "local",
  modelSelection: MODEL,
  modelStack: {},
  instructionsMd: "",
  pinned: false,
  needsAttention: false,
  createdAt: "2026-11-27T00:00:00.000Z",
  updatedAt: "2026-11-27T00:00:00.000Z",
  ...overrides,
});

describe("orderAgents", () => {
  const agents = [
    makeAgent({ name: "Zed", pinned: false, updatedAt: "2026-12-02T12:00:00.000Z" }),
    makeAgent({ name: "Scout", pinned: true, updatedAt: "2026-12-01T08:00:00.000Z" }),
    makeAgent({ name: "Alpha", pinned: false, updatedAt: "2026-12-02T09:00:00.000Z" }),
    makeAgent({ name: "Builder", pinned: true, updatedAt: "2026-12-02T10:00:00.000Z" }),
  ];

  test("gives an orchestrator no place of its own", () => {
    const orchestrator = makeAgent({ name: "Zulu", kind: "orchestrator" });
    for (const sort of ["name", "recent"] as const) {
      expect(orderAgents([...agents, orchestrator], sort).at(-1)).toBe(orchestrator);
    }
  });

  test("keeps pinned agents ahead of unpinned agents when sorting by recency", () => {
    expect(orderAgents(agents, "recent").map((agent) => agent.name)).toEqual([
      "Builder",
      "Scout",
      "Zed",
      "Alpha",
    ]);
  });

  test("keeps pinned agents ahead of unpinned agents when sorting by name", () => {
    expect(orderAgents(agents, "name").map((agent) => agent.name)).toEqual([
      "Builder",
      "Scout",
      "Alpha",
      "Zed",
    ]);
  });
});
