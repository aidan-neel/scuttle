import { describe, expect, it } from "bun:test";
import { EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { removeLocalAgent, removeLocalThread } from "../../src/cloud/cloudFleetMaterialize.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { makeAppLayer } from "../../src/server.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { MAX_INSTRUCTIONS_CHARS } from "../../src/services/agent/agentOrchestration.ts";
import { writeGlobalAgentContext } from "../../src/services/agent/globalAgentContextStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { runApp } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

describe("default master agent", () => {
  const temp = useTempDirs();
  const fresh = () =>
    makeAppLayer({
      dbPath: ":memory:",
      dataDir: temp.make("scuttle-master-"),
      seedCwdProject: false,
    });

  it("seeds one idle local master under concurrent reads with no projects", () =>
    runApp(
      () =>
        Effect.gen(function* () {
          const projects = yield* ProjectService;
          const agents = yield* AgentService;
          expect(yield* projects.list()).toHaveLength(0);
          const lists = yield* Effect.all(
            Array.from({ length: 8 }, () => agents.list()),
            { concurrency: "unbounded" },
          );
          const master = lists[0]![0]!;
          for (const list of lists) expect(list).toEqual([master]);
          expect(master).toMatchObject({
            name: "Scuttle",
            isDefault: true,
            pinned: true,
            useGlobalContext: true,
            runtime: "local",
          });
          expect(master.environment).toBeUndefined();
          expect(master.instructionsMd.length).toBeLessThanOrEqual(MAX_INSTRUCTIONS_CHARS);
          expect(master.instructionsMd).toContain("scuttle_agent_message");
          expect((yield* projects.get(master.projectId)).isScratch).toBe(true);
          const { primaryThread } = yield* agents.getDetail(master.id);
          expect(primaryThread.thread.id).toBe(master.primaryThreadId);
          expect(primaryThread.thread.status.kind).toBe("idle");
          const { db } = yield* SqliteDatabase;
          expect(db.query("SELECT id FROM threads").all()).toHaveLength(1);
        }),
      fresh(),
    ));

  it("pins an existing master once and respects a later unpin", () =>
    runApp(
      () =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const { db } = yield* SqliteDatabase;
          const master = (yield* agents.list())[0]!;
          const other = yield* agents.create({ path: temp.make("other-"), name: "Scuttle" });
          yield* agents.update(master.id, { pinned: false });
          yield* agents.createMemory(master.id, {
            category: "fact",
            title: "Build",
            content: "Run tests first",
            pinned: false,
            source: "user",
          });
          const before = yield* agents.getDetail(master.id);
          const unchanged = yield* agents.getDetail(other.id);
          db.run("PRAGMA user_version = 14");
          applyScuttleMigrations(db);
          expect(yield* agents.getDetail(master.id)).toEqual({
            ...before,
            agent: { ...before.agent, pinned: true },
          });
          expect(yield* agents.getDetail(other.id)).toEqual(unchanged);
          yield* agents.update(master.id, { pinned: false });
          applyScuttleMigrations(db);
          expect((yield* agents.list())[0]!.pinned).toBe(false);
        }),
      fresh(),
    ));

  it("sorts ahead of pinned agents and stays protected after renaming", () =>
    runApp(
      () =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const master = (yield* agents.list())[0]!;
          const other = yield* agents.create({ path: temp.make("other-"), name: "Scuttle" });
          yield* agents.update(other.id, { pinned: true });
          expect((yield* agents.list())[0]!.id).toBe(master.id);
          const renamed = yield* agents.update(master.id, { name: "Jarvis" });
          expect(renamed).toMatchObject({ name: "Jarvis", isDefault: true });
          expect(renamed.instructionsMd).toContain("You are **Jarvis**");
          expect((yield* Effect.flip(agents.remove(master.id))).reason).toBe("rejected");
          const error = yield* Effect.flip(
            agents.moveEnvironment(master.id, {
              targetEnvironmentId: EnvironmentId.make("remote"),
            }),
          );
          expect(error).toMatchObject({
            reason: "invalid",
            detail: "Jarvis stays on this machine and orchestrates across all linked environments.",
          });
          const { db } = yield* SqliteDatabase;
          expect(removeLocalAgent(db, master.id)).toBeNull();
          expect(removeLocalThread(db, master.primaryThreadId)).toBeNull();
          const detail = yield* agents.getDetail(master.id);
          expect(detail.agent).toMatchObject({ name: "Jarvis", isDefault: true });
          expect(detail.primaryThread.thread.title).toBe("Jarvis");
          yield* agents.update(master.id, {
            instructionsMd: "Custom rules",
            useGlobalContext: false,
          });
          expect(yield* agents.update(master.id, { name: "Nova" })).toMatchObject({
            isDefault: true,
            instructionsMd: "Custom rules",
            useGlobalContext: false,
          });
        }),
      fresh(),
    ));

  it("clears scratch threads and reports each deletion while preserving master context", () =>
    runApp(
      (events) =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const projects = yield* ProjectService;
          const threads = yield* ThreadService;
          const { db } = yield* SqliteDatabase;
          const master = (yield* agents.list())[0]!;
          const scratch = yield* projects.ensureScratch({});
          const standalone = [];
          for (const title of ["One", "Two"]) {
            standalone.push(
              yield* threads.createIdle({
                projectId: scratch.id,
                title,
                runtime: "local",
                branch: "main",
                modelSelection: master.modelSelection,
              }),
            );
          }
          writeGlobalAgentContext(db, { content: "Use shared labels" });
          yield* agents.createMemory(master.id, {
            category: "fact",
            title: "Invariant",
            content: "Preserve golden files",
            pinned: true,
            source: "user",
          });
          yield* agents.createMemory(master.id, {
            category: "fact",
            title: "Quartz parser",
            content: "Prefer token streams",
            pinned: false,
            source: "user",
          });
          yield* agents.writeScratchpad(master.id, { content: "Review the changelog" });
          yield* projects.remove(scratch.id);
          for (const thread of standalone) {
            expect(readThreadById(db, thread.id)).toBeNull();
            expect(events).toContainEqual({ kind: "thread.deleted", threadId: thread.id });
          }
          expect((yield* projects.get(scratch.id)).isScratch).toBe(true);
          const detail = yield* agents.getDetail(master.id);
          expect(detail.memories).toHaveLength(2);
          const { prompt } = wrapPromptForThread({
            db,
            thread: detail.primaryThread.thread,
            userPrompt: "Quartz parser",
            userMessage: "Quartz parser",
            apiBaseUrl: "http://example.test",
            providerKind: "claude",
          });
          for (const text of [
            "<scuttle_global_context>",
            "Use shared labels",
            "Preserve golden files",
            "Prefer token streams",
            "Review the changelog",
            "Scope: Master orchestrator (all projects, agents, and linked machines)",
          ])
            expect(prompt).toContain(text);
          expect(prompt).not.toContain("<scuttle_checkout>");
        }),
      fresh(),
    ));
});
