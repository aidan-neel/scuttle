import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { listMemories, searchMemories } from "../../src/services/agent/agentMemoryStore.ts";
import { consolidateDuplicateMemories } from "../../src/services/agent/memoryConsolidation.ts";
import { BOT_ID, makeMemoryDb } from "../support/memoryDb.ts";

describe("memory consolidation", () => {
  let memories: ReturnType<typeof makeMemoryDb>;
  beforeEach(() => {
    memories = makeMemoryDb();
  });
  afterEach(() => memories.db.close());

  const now = "2026-02-01T00:00:00.000Z";
  const consolidate = () => consolidateDuplicateMemories(memories.db, BOT_ID, now);
  const active = () => listMemories(memories.db, BOT_ID);
  const activeIds = () =>
    active()
      .map((m) => m.id)
      .sort();
  const deployRule =
    "Production deploys use blue-green rollouts behind the load balancer with automatic health checks";

  it("supersedes the older memory with the same title and keeps its pin", () => {
    const older = memories.add("API  port", "Runs on 4310.", { pinned: true });
    const newer = memories.add("api port", "Runs on 4320.");
    expect(consolidate()).toEqual([{ ...older, supersededAt: now }]);
    expect(active()).toEqual([{ ...newer, pinned: true, supersedesId: older.id }]);
    expect(searchMemories(memories.db, BOT_ID, "4310")).toEqual([]);
    expect(searchMemories(memories.db, BOT_ID, "port").map((m) => m.id)).toEqual([newer.id]);
  });

  it("supersedes a near copy under another title", () => {
    const older = memories.add("Deploy rule", `${deployRule}.`);
    const newer = memories.add("Deploys rule", `${deployRule}, always.`);
    expect(consolidate().map((m) => m.id)).toEqual([older.id]);
    expect(activeIds()).toEqual([newer.id]);
  });

  it("changes nothing the second time", () => {
    memories.add("API port", "Runs on 4310.", { pinned: true });
    memories.add("API port", "Runs on 4320.");
    memories.add("api port", "Runs on 4330.");
    expect(consolidate()).toHaveLength(2);
    const after = active();
    expect(consolidate()).toEqual([]);
    expect(active()).toEqual(after);
  });

  it.each([
    ["are in different categories", ["API port", "Runs on 4310.", "decision"], ["API port", "x"]],
    ["are short and only look alike", ["Port A", "Open."], ["Port B", "Open."]],
    [
      "share an opening but end differently",
      ["Rule one", `${deployRule} in Frankfurt Dublin Oregon Tokyo`],
      ["Rule two", `${deployRule} except weekends holidays freezes audits`],
    ],
    [
      "say opposite things",
      ["Billing on Fridays", "Do not deploy billing to production on Fridays during the freeze."],
      ["Fridays billing", "Deploy billing to production on Fridays during the freeze."],
    ],
  ] as const)("keeps memories that %s", (_case, first, second) => {
    memories.add(first[0], first[1], { category: first[2] ?? "fact" });
    memories.add(second[0], second[1]);
    expect(consolidate()).toEqual([]);
    expect(active()).toHaveLength(2);
  });
});
