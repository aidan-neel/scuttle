/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import { AgentDelegationId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { workedFor } from "../../../src/components/agents/CrewHandoffLine.tsx";
import { heightReveal, reducedHeightReveal } from "../../../src/lib/motion.ts";

const delegation = (overrides: Partial<AgentDelegation> = {}): AgentDelegation => ({
  id: AgentDelegationId.make("d1"),
  parentThreadId: ThreadId.make("captain"),
  childThreadId: ThreadId.make("child-d1"),
  role: "medium",
  kind: "task",
  title: "Sort bots",
  brief: "Sort them",
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "opus" },
  status: "running",
  bounceCount: 0,
  maxBounces: 3,
  createdAt: "2026-12-05T10:00:00.000Z",
  ...overrides,
});

describe("workedFor", () => {
  test("writes a settled worker's time like the live clock, so the digits hold still", () => {
    const done = delegation({ status: "completed", completedAt: "2026-12-05T10:01:08.000Z" });

    expect(workedFor(done)).toBe("1m 08s");
  });

  test("has no time for a worker that has not settled", () => {
    expect(workedFor(delegation())).toBeNull();
  });
});

describe("reducedHeightReveal", () => {
  test("opens its height in one layout pass while only opacity eases", () => {
    expect(reducedHeightReveal.transition.height.duration).toBe(0);
    expect(reducedHeightReveal.transition.duration).toBeGreaterThan(0);
  });

  test("fades out before it gives its height back, so content below moves once", () => {
    const { transition } = reducedHeightReveal.exit;

    expect(transition.height.duration).toBe(0);
    expect(transition.height.delay).toBe(transition.duration);
  });

  test("starts and ends at the same values as the full reveal", () => {
    const { transition: _, ...exitsAt } = reducedHeightReveal.exit;

    expect(reducedHeightReveal.initial).toEqual(heightReveal.initial);
    expect(reducedHeightReveal.animate).toEqual(heightReveal.animate);
    expect(exitsAt).toEqual(heightReveal.exit);
  });
});
