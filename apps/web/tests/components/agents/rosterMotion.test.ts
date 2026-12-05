/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import { AgentDelegationId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { workedFor } from "../../../src/components/agents/CrewHandoffLine.tsx";
import { heightReveal, reducedHeightLeave, reducedHeightReveal } from "../../../src/lib/motion.ts";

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
  test("never animates height, so a box's height lands in the commit that mounts or removes it", () => {
    const states = [
      reducedHeightReveal.initial,
      reducedHeightReveal.animate,
      reducedHeightReveal.exit,
    ];

    expect(states.every((state) => !("height" in state))).toBe(true);
  });

  test("a leaving box gives its height back at once but keeps its content painted while it fades", () => {
    expect(reducedHeightLeave.style).toEqual({ height: 0, overflow: "visible", contain: "layout" });
    expect(reducedHeightLeave.exit.opacity).toBe(0);
  });

  test("fades in and out like the full reveal", () => {
    expect(reducedHeightReveal.initial.opacity).toBe(heightReveal.initial.opacity);
    expect(reducedHeightReveal.animate.opacity).toBe(heightReveal.animate.opacity);
    expect(reducedHeightReveal.exit.opacity).toBe(heightReveal.exit.opacity);
    expect(reducedHeightReveal.transition.duration).toBeGreaterThan(0);
  });
});
