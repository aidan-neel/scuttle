/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { Agent, type AgentDelegation, DelegationLink } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { AgentDelegationId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { crewThreadLabel } from "../../../src/components/agents/AgentProfileDialog.tsx";
import {
  briefNeedsCollapse,
  crewKeyLabel,
  findDelegationForThread,
  formatLocation,
  groupDelegationsByTurn,
  mapWorkerParents,
  memberSeparator,
} from "../../../src/components/agents/crewModel.ts";
import { briefTurnId } from "../../../src/components/thread/CrewBriefCard.tsx";

const delegation = (
  id: string,
  overrides: Partial<Omit<AgentDelegation, "id" | "childThreadId">> = {},
): AgentDelegation => ({
  id: AgentDelegationId.make(id),
  parentThreadId: ThreadId.make("captain"),
  childThreadId: ThreadId.make(`child-${id}`),
  role: "medium",
  kind: "task",
  title: `Task ${id}`,
  brief: `Brief for ${id}`,
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "opus" },
  status: "running",
  starting: false,
  bounceCount: 0,
  maxBounces: 3,
  createdAt: "2026-11-29T10:00:00.000Z",
  ...overrides,
});

describe("crewKeyLabel", () => {
  test("prefers the key, then the title", () => {
    expect(crewKeyLabel({ key: "SCUT-42", title: "Add history" })).toBe("SCUT-42");
    expect(crewKeyLabel({ key: "  ", title: "Add history" })).toBe("Add history");
    expect(crewKeyLabel({ title: "" })).toBe("Thread");
  });

  test("labels runtime locations", () => {
    expect(formatLocation("worktree")).toBe("Worktree");
    expect(formatLocation("local")).toBe("Local");
  });
});

describe("groupDelegationsByTurn", () => {
  const turns = [
    { id: TurnId.make("t1"), startedAt: "2026-11-29T10:00:00.000Z" },
    { id: TurnId.make("t2"), startedAt: "2026-11-29T11:00:00.000Z" },
  ];

  test("assigns each delegation to the latest turn that started before it", () => {
    const grouped = groupDelegationsByTurn(turns, [
      delegation("a", { createdAt: "2026-11-29T10:30:00.000Z" }),
      delegation("b", { createdAt: "2026-11-29T11:05:00.000Z" }),
      delegation("c", { createdAt: "2026-11-29T09:00:00.000Z" }),
    ]);
    expect(grouped.get("t1")?.map((d) => String(d.id))).toEqual(["a", "c"]);
    expect(grouped.get("t2")?.map((d) => String(d.id))).toEqual(["b"]);
  });

  test("is empty without turns", () => {
    expect(groupDelegationsByTurn([], [delegation("a")]).size).toBe(0);
  });
});

describe("crew helpers", () => {
  test("joins members with commas and a final and", () => {
    expect([0, 1, 2].map((i) => memberSeparator(i, 3))).toEqual(["", ", ", " and "]);
    expect([0, 1].map((i) => memberSeparator(i, 2))).toEqual(["", " and "]);
  });

  test("collapses briefs longer than three lines", () => {
    expect(briefNeedsCollapse("one\ntwo\nthree")).toBe(false);
    expect(briefNeedsCollapse("one\ntwo\nthree\nfour")).toBe(true);
    expect(briefNeedsCollapse("x".repeat(400))).toBe(true);
  });

  test("finds delegations from thread or agent work", () => {
    const fromWork = delegation("w");
    expect(findDelegationForThread("child-w", {}, { agent: { delegations: [fromWork] } })?.id).toBe(
      AgentDelegationId.make("w"),
    );
    expect(findDelegationForThread("missing", {}, {})).toBeUndefined();
  });

  test("pluralizes the crew count", () => {
    expect(crewThreadLabel(0)).toBe("0 threads");
    expect(crewThreadLabel(1)).toBe("1 thread");
  });

  test("identifies the first turn that carries the brief", () => {
    const brief = delegation("a", { brief: "Add composer history" });
    const first = {
      id: TurnId.make("t1"),
      userMessage: "Context…\n\nAdd composer history\n\nRules…",
    };
    const turns = [first, { id: TurnId.make("t2"), userMessage: "follow up" }];
    expect(briefTurnId(turns, brief)).toBe(TurnId.make("t1"));
    expect(briefTurnId(turns, undefined)).toBeNull();
    expect(briefTurnId([{ ...first, origin: "system" as const }], brief)).toBeNull();
  });
});

describe("mapWorkerParents", () => {
  const captain = Schema.decodeUnknownSync(Agent)({
    id: "agent-1",
    projectId: "p1",
    projectName: "Scuttle",
    projectPath: "/repo",
    primaryThreadId: "captain",
    name: "Captain",
    purpose: "",
    runtime: "local",
    modelSelection: { providerId: "claude", providerKind: "claude", model: "opus" },
    modelStack: {},
    instructionsMd: "",
    pinned: false,
    needsAttention: false,
    createdAt: "2026-11-29T10:00:00.000Z",
    updatedAt: "2026-11-29T10:00:00.000Z",
  });
  const link = Schema.decodeUnknownSync(DelegationLink)({
    delegationId: "d1",
    parentThreadId: "captain",
    childThreadId: "child-d1",
    status: "running",
    title: "Task",
    role: "medium",
    providerId: "claude",
    model: "opus",
  });

  test("names a worker's parent from sidebar links before any agent work has loaded", () => {
    expect(mapWorkerParents([captain], [link], {}).get("child-d1")?.name).toBe("Captain");
  });

  test("ignores links whose parent thread belongs to no agent", () => {
    expect(mapWorkerParents([], [link], {}).size).toBe(0);
  });
});
