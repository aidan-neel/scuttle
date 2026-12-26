/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import {
  activeCrew,
  crewRowFor,
  lastWorkerStopped,
} from "../../../src/components/agents/crewRowFor.tsx";
import { makeDelegation } from "../../support/workspaceFixtures.ts";

const LEAD = "lead";
const NO_ASKS = { members: [], respond: async () => undefined };

const worker = (id: string, overrides: Partial<AgentDelegation> = {}) =>
  makeDelegation(id, { parentThreadId: ThreadId.make(LEAD), ...overrides });

const rowFor = (delegations: ReadonlyArray<AgentDelegation>) =>
  crewRowFor({ threadId: LEAD, turns: [], delegations, crew: NO_ASKS });

describe("the conversation's crew row", () => {
  test.each(["queued", "running", "waiting_parent"] as const)("keeps a %s worker", (status) => {
    expect(activeCrew(LEAD, [worker("w", { status })])).toHaveLength(1);
    expect(rowFor([worker("w", { status })])).not.toBeNull();
  });

  test.each(["completed", "failed", "canceled", "needs_review"] as const)(
    "drops a %s worker, and the whole row with the last one",
    (status) => {
      const running = worker("running");
      const settled = worker("settled", { status });

      expect(activeCrew(LEAD, [settled, running])).toEqual([running]);
      expect(rowFor([settled])).toBeNull();
    },
  );

  test("lists the thread's own workers oldest first", () => {
    const newer = worker("newer", { createdAt: "2026-12-26T10:05:00.000Z" });
    const older = worker("older", { createdAt: "2026-12-26T10:00:00.000Z" });
    const elsewhere = worker("elsewhere", { parentThreadId: ThreadId.make("other") });

    expect(activeCrew(LEAD, [newer, elsewhere, older])).toEqual([older, newer]);
  });
});

describe("whether the last worker was stopped", () => {
  const settledAt = (id: string, minute: number, status: AgentDelegation["status"]) =>
    worker(id, { status, completedAt: `2026-12-26T10:0${minute}:00.000Z` });

  test("follows the worker that settled last, whatever order they are listed in", () => {
    const finished = settledAt("finished", 1, "completed");
    const stopped = settledAt("stopped", 2, "canceled");

    expect(lastWorkerStopped(LEAD, [stopped, finished])).toBe(true);
    expect(lastWorkerStopped(LEAD, [stopped, settledAt("later", 3, "completed")])).toBe(false);
  });

  test("is false before any worker of this thread settled", () => {
    const elsewhere = worker("elsewhere", {
      parentThreadId: ThreadId.make("other"),
      status: "canceled",
    });

    expect(lastWorkerStopped(LEAD, [worker("running"), elsewhere])).toBe(false);
  });
});
