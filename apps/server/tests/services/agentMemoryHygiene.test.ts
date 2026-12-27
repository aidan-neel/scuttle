import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AgentMemory, type ServerPushEvent } from "@scuttle/contracts";
import { AgentMemoryId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { dispatchAgentResourceMcpTool } from "../../src/mcp/agentResourceMcpTools.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import {
  deleteMemoryRow,
  insertMemory,
  listMemories,
  searchMemories,
  searchTokens,
  updateMemoryRow,
} from "../../src/services/agent/agentMemoryStore.ts";
import { removeDir } from "../support/removeDir.ts";

describe("agent memory hygiene & FTS5", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    while (tempRoots.length > 0) {
      const dir = tempRoots.pop()!;
      removeDir(dir);
    }
  });

  it("filters stopwords and <2 char tokens, deduplicates, and caps at 12 high-signal tokens", () => {
    const tokens = searchTokens(
      "the quick brown fox and the lazy dog with a x y z in sqlite fts5 sqlite cache token budget rollover epoch compaction delta header extra",
    );
    expect(tokens).toHaveLength(12);
    for (const skipped of ["the", "and", "a", "x"]) expect(tokens).not.toContain(skipped);
    expect(tokens.filter((token) => token === "sqlite")).toHaveLength(1);
    expect(tokens).toContain("epoch");
  });

  it("deduplicates creates by normalized title, excludes superseded rows, keeps FTS5 atomic, and tracks hits", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-mem-test-"));
    tempRoots.push(root);
    const repo = NodePath.join(root, "repo");
    NodeFS.mkdirSync(repo, { recursive: true });

    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;

          const proj = yield* projects.create({ path: repo, name: "mem-repo" });
          const agent = (yield* agents.list()).find((a) => a.projectId === proj.id)!;

          const first = yield* agents.createMemory(agent.id, {
            category: "fact",
            title: "  API   Port ",
            content: "Runs on port 4310",
            pinned: true,
          });
          const merged = yield* agents.createMemory(agent.id, {
            category: "fact",
            title: "api port",
            content: "Runs on port 4320",
            pinned: false,
          });
          expect(merged.id).toBe(first.id);
          expect(merged.content).toBe("Runs on port 4320");
          expect(merged.pinned).toBe(true);
          expect(yield* agents.listMemories(agent.id)).toHaveLength(1);

          const decisionMem = yield* agents.createMemory(agent.id, {
            category: "decision",
            title: "api port",
            content: "Keep ephemeral port in tests",
            pinned: false,
          });
          expect(decisionMem.id).not.toBe(first.id);

          expect(searchMemories(db, agent.id, "port", 10).map((m) => m.id)).toEqual([
            first.id,
            decisionMem.id,
          ]);

          const supersededAt = new Date().toISOString();
          updateMemoryRow(db, { ...decisionMem, supersededAt, updatedAt: supersededAt });
          expect(listMemories(db, agent.id).map((m) => m.id)).toEqual([first.id]);
          expect(searchMemories(db, agent.id, "ephemeral", 10)).toHaveLength(0);

          expect(first.hitCount).toBe(0);
          yield* agents.listMemories(agent.id, "port");
          const afterHit = (yield* agents.listMemories(agent.id)).find((m) => m.id === first.id)!;
          expect(afterHit.hitCount).toBe(1);
          expect(afterHit.lastAccessedAt).toBeDefined();

          const now = new Date().toISOString();
          const txMem = {
            ...first,
            id: AgentMemoryId.make("mem-tx-1"),
            title: "Atomic FTS check",
            content: "UniqueTokenAlpha",
            pinned: false,
            hitCount: 0,
            createdAt: now,
            updatedAt: now,
          };
          insertMemory(db, txMem);
          expect(searchMemories(db, agent.id, "UniqueTokenAlpha").map((m) => m.id)).toContain(
            txMem.id,
          );
          updateMemoryRow(db, { ...txMem, content: "UniqueTokenBeta", updatedAt: now });
          expect(searchMemories(db, agent.id, "UniqueTokenAlpha")).toHaveLength(0);
          expect(searchMemories(db, agent.id, "UniqueTokenBeta").map((m) => m.id)).toContain(
            txMem.id,
          );
          deleteMemoryRow(db, agent.id, txMem.id);
          expect(searchMemories(db, agent.id, "UniqueTokenBeta")).toHaveLength(0);
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  const withTwoBots = async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-mem-test-"));
    tempRoots.push(root);
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    const services = await runtime.runPromise(
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const agents = yield* AgentService.AgentService;
        const bots = [];
        for (const name of ["one", "two"]) {
          const path = NodePath.join(root, name);
          NodeFS.mkdirSync(path);
          const project = yield* projects.create({ path, name });
          bots.push((yield* agents.list()).find((a) => a.projectId === project.id)!);
        }
        const { db } = yield* Sqlite.SqliteDatabase;
        return { agents, db, eventBus: yield* EventBus.EventBus, bot: bots[0]!, other: bots[1]! };
      }),
    );
    const events: ServerPushEvent[] = [];
    services.eventBus.subscribe((event) => {
      if (event.kind.startsWith("agent.memory.")) events.push(event);
    });
    const save = (title: string, supersedes: ReadonlyArray<string> = [], agent = services.bot) =>
      runtime.runPromise(
        services.agents.createMemory(agent.id, {
          category: "decision",
          title,
          content: `${title} content`,
          supersedes: supersedes.map((id) => AgentMemoryId.make(id)),
        }),
      );
    const activeIds = () => listMemories(services.db, services.bot.id).map((m) => m.id);
    return { ...services, runtime, events, save, activeIds };
  };

  it("replaces the memories a save supersedes and announces their removal", async () => {
    const { runtime, agents, db, bot, events, activeIds, save } = await withTwoBots();
    try {
      const first = await save("Rolling deploys");
      const second = await save("Manual deploys");
      await runtime.runPromise(agents.updateMemory(bot.id, second.id, { pinned: true }));
      events.length = 0;

      const result = await dispatchAgentResourceMcpTool(
        "scuttle_memory_save",
        {
          category: "decision",
          title: "Blue-green deploys",
          content: "Deploys are blue-green.",
          supersedes: [first.id, second.id, first.id],
        },
        bot.id,
        agents,
      );
      const saved = Schema.decodeUnknownSync(AgentMemory)(result);

      const [memory] = listMemories(db, bot.id);
      expect(activeIds()).toEqual([saved.id]);
      expect(memory).toMatchObject({ supersedesId: first.id, pinned: true });
      expect(searchMemories(db, bot.id, "deploys").map((m) => m.id)).toEqual([memory!.id]);
      expect(events).toEqual([
        { kind: "agent.memory.deleted", agentId: bot.id, memoryId: first.id },
        { kind: "agent.memory.deleted", agentId: bot.id, memoryId: second.id },
        { kind: "agent.memory.upserted", memory: memory! },
      ]);

      events.length = 0;
      const retried = await save("Blue-green deploys", [first.id]);
      expect(retried.id).toBe(memory!.id);
      expect(retried.supersedesId).toBe(first.id);
      expect(events.map((event) => event.kind)).toEqual(["agent.memory.upserted"]);
    } finally {
      await runtime.dispose();
    }
  });

  it("leaves one memory when a save supersedes the one with its own title", async () => {
    const { runtime, activeIds, save } = await withTwoBots();
    try {
      const old = await save("Deploy rule");
      const saved = await save("Deploy rule", [old.id]);
      expect(saved.id).not.toBe(old.id);
      expect(saved.supersedesId).toBe(old.id);
      expect(activeIds()).toEqual([saved.id]);
    } finally {
      await runtime.dispose();
    }
  });

  it("saves nothing when a superseded id is unknown or belongs to another Bot", async () => {
    const { runtime, other, events, activeIds, save } = await withTwoBots();
    try {
      const mine = await save("Deploy rule");
      const theirs = await save("Their rule", [], other);
      events.length = 0;
      for (const id of ["mem-missing", theirs.id]) {
        await expect(save("New rule", [mine.id, id])).rejects.toThrow(
          new RegExp(`"${id}".*scuttle_memory_list`),
        );
      }
      expect(activeIds()).toEqual([mine.id]);
      expect(events).toEqual([]);
    } finally {
      await runtime.dispose();
    }
  });

  it("keeps the superseded memories when writing the new one fails", async () => {
    const { runtime, db, bot, events, activeIds, save } = await withTwoBots();
    try {
      const old = await save("Deploy rule");
      db.run(
        "CREATE TRIGGER reject_memory BEFORE INSERT ON agent_memories BEGIN SELECT RAISE(ABORT, 'disk full'); END",
      );
      events.length = 0;
      await expect(save("New rule", [old.id])).rejects.toThrow("disk full");
      expect(activeIds()).toEqual([old.id]);
      expect(searchMemories(db, bot.id, "deploy").map((m) => m.id)).toEqual([old.id]);
      expect(events).toEqual([]);
    } finally {
      await runtime.dispose();
    }
  });
});
