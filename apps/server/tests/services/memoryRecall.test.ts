import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { AgentId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { searchMemories, updateMemoryRow } from "../../src/services/agent/agentMemoryStore.ts";
import { matchMemories } from "../../src/services/agent/memoryMatching.ts";
import { BOT_ID, makeMemoryDb } from "../support/memoryDb.ts";

describe("memory recall", () => {
  let memories: ReturnType<typeof makeMemoryDb>;
  beforeEach(() => {
    memories = makeMemoryDb();
  });
  afterEach(() => memories.db.close());

  const recall = (message: string) =>
    matchMemories(memories.db, { agentId: BOT_ID, message, excludedIds: [] }).map((m) => m.id);
  const search = (query: string) => searchMemories(memories.db, BOT_ID, query).map((m) => m.id);

  it("finds a memory when the message paraphrases it", () => {
    const memory = memories.add("Release process", "Deploys use blue-green rollouts.");
    expect(recall("how should I be deploying this?")).toEqual([memory.id]);
  });

  it("counts coverage across different forms of the same words", () => {
    const memory = memories.add("Queue draining", "When deploying workers, drain queued jobs.");
    expect(recall("The deploy script lost a worker job, why?")).toEqual([memory.id]);
  });

  it("ranks a memory covering more of the message above a better category", () => {
    const wide = memories.add("Staging note", "Deploy staging databases nightly.", {
      category: "issue",
    });
    const narrow = memories.add("Staging rule", "Deploy staging carefully.", {
      category: "decision",
    });
    expect(recall("Deploy the staging databases")).toEqual([wide.id, narrow.id]);
  });

  it("ranks pinned first, then standing rules, facts, and issue notes", () => {
    const add = (rest: Parameters<typeof memories.add>[2]) =>
      memories.add("Router setup", "The web router is file based.", rest);
    const issue = add({ category: "issue" });
    const decision = add({ category: "decision" });
    const fact = add({ category: "fact" });
    const pinned = add({ category: "pr", pinned: true });
    expect(recall("How is the web router set up?")).toEqual([
      pinned.id,
      decision.id,
      fact.id,
      issue.id,
    ]);
  });

  it("ranks the more recently updated of two equal memories first", () => {
    const older = memories.add("Router setup", "The web router is file based.");
    const newer = memories.add("Router setup", "The web router is file based.", {
      updatedAt: new Date().toISOString(),
    });
    expect(recall("web router")).toEqual([newer.id, older.id]);
  });

  it("returns nothing for an unrelated message", () => {
    memories.add("Release process", "Deploys use blue-green rollouts.");
    memories.add("Router choice", "Use TanStack Router in the web app.");
    expect(recall("What should the onboarding email say to new customers?")).toEqual([]);
  });

  it("accepts one long word of a longer message only when it names the memory", () => {
    const named = memories.add("Kubernetes ingress", "Traffic enters through nginx.");
    memories.add("Cluster notes", "Everything runs on kubernetes.");
    expect(recall("Explain our kubernetes situation tomorrow")).toEqual([named.id]);
  });

  it.each([
    ["Password hashing", "I'm passing props down to the sidebar"],
    ["Admin API port", "I'm adding a new settings page"],
  ])("does not accept %s for a word whose stem only starts it", (title, message) => {
    memories.add(title, "Keep it safe.");
    expect(recall(message)).toEqual([]);
  });

  it("never returns a superseded memory", () => {
    const old = memories.add("Release process", "Deploys use blue-green rollouts.");
    updateMemoryRow(memories.db, { ...old, supersededAt: new Date().toISOString() });
    expect(recall("deploying rollouts")).toEqual([]);
    expect(search("deploying rollouts")).toEqual([]);
    expect(search("blue-green")).toEqual([]);
  });

  it("searches by word forms, best match first, without requiring several words", () => {
    const partial = memories.add("Rollback", "Rollbacks are manual.");
    const full = memories.add("Release process", "Deploys and rollbacks use blue-green rollouts.");
    memories.add("Router choice", "Use TanStack Router.");
    expect(search("deploying rollback")).toEqual([full.id, partial.id]);
  });

  it("recalls nothing for another Bot", () => {
    memories.add("Release process", "Deploys use blue-green rollouts.", {
      agentId: AgentId.make("agent-2"),
    });
    expect(recall("deploying rollouts")).toEqual([]);
  });

  it("rebuilds an index made without stemming and keeps active memories searchable", () => {
    const { db, add } = memories;
    db.run("DROP TABLE agent_memories_fts");
    db.run(
      "CREATE VIRTUAL TABLE agent_memories_fts USING fts5(id UNINDEXED, agent_id UNINDEXED, title, content)",
    );
    const active = add("Release process", "Deploys use blue-green rollouts.");
    add("Old release process", "Deploys were manual.", { supersededAt: "2026-01-01" });
    expect(recall("deploying")).toEqual([]);

    applyScuttleMigrations(db);
    const indexed = () => db.query("SELECT id FROM agent_memories_fts").all();
    expect(recall("deploying")).toEqual([active.id]);
    expect(indexed()).toEqual([{ id: active.id }]);

    applyScuttleMigrations(db);
    expect(indexed()).toEqual([{ id: active.id }]);
  });
});
