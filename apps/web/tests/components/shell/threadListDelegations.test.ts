/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { collectDelegatedThreadIds } from "../../../src/components/shell/ThreadList.tsx";

describe("collectDelegatedThreadIds", () => {
  test("merges child thread ids from links, agent work, and thread delegations", () => {
    const ids = collectDelegatedThreadIds(
      [{ childThreadId: "link-child" }],
      {
        agentA: { delegations: [{ childThreadId: "agent-child" }, { childThreadId: "shared" }] },
        agentB: { delegations: [] },
      },
      { parent: [{ childThreadId: "thread-child" }, { childThreadId: "shared" }] },
    );
    expect([...ids].toSorted()).toEqual(["agent-child", "link-child", "shared", "thread-child"]);
  });

  test("returns an empty set when nothing is delegated", () => {
    expect(collectDelegatedThreadIds([], {}, {}).size).toBe(0);
  });
});
