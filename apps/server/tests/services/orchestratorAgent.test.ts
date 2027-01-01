import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { type AgentDetail, EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { decodeAgentProfile } from "../../src/mcp/agentCreateMcpTool.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { MAX_INSTRUCTIONS_CHARS } from "../../src/services/agent/agentOrchestration.ts";
import { writeGlobalAgentContext } from "../../src/services/agent/globalAgentContextStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { runApp } from "../support/appRun.ts";
import { rewindToDefaultAgentSchema } from "../support/defaultAgentSchema.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const orchestrator = (name: string) => ({ kind: "orchestrator", name }) as const;

describe("orchestrator agents", () => {
  const temp = useTempDirs();
  const appOn = (dbPath: string) =>
    makeAppLayer({ dbPath, dataDir: temp.make("scuttle-orchestrator-"), seedCwdProject: false });
  const fresh = () => appOn(":memory:");

  it("are never created automatically on a new install", () =>
    runApp(
      () =>
        Effect.gen(function* () {
          const agents = yield* AgentService;

          expect(yield* agents.list()).toEqual([]);
          expect(yield* (yield* ProjectService).list()).toEqual([]);
        }),
      fresh(),
    ));

  it("are created outside any project, and several can exist", () =>
    runApp(
      () =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const first = yield* agents.create(orchestrator("Scuttle"));
          const second = yield* agents.create(orchestrator("Atlas"));

          expect((yield* agents.list()).map((agent) => agent.id).toSorted()).toEqual(
            [first.id, second.id].toSorted(),
          );
          expect(first).toMatchObject({ kind: "orchestrator", pinned: false, runtime: "local" });
          expect(first.instructionsMd.length).toBeLessThanOrEqual(MAX_INSTRUCTIONS_CHARS);
          expect(first.instructionsMd).toContain("across all registered projects");
          expect((yield* (yield* ProjectService).get(first.projectId)).isScratch).toBe(true);
        }),
      fresh(),
    ));

  it("reject a project, a folder, a worktree or another machine", () =>
    runApp(
      () =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const environmentId = EnvironmentId.make("remote");
          for (const placement of [
            { path: temp.make("placed-") },
            { runtime: "worktree" } as const,
            { environmentId },
          ]) {
            const error = yield* Effect.flip(
              agents.create({ ...orchestrator("Scuttle"), ...placement }),
            );
            expect(error.reason).toBe("invalid");
          }

          expect(yield* agents.list()).toEqual([]);
        }),
      fresh(),
    ));

  it("can be renamed and stay on their machine", () =>
    runApp(
      () =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const { id } = yield* agents.create(orchestrator("Scuttle"));

          const renamed = yield* agents.update(id, { name: "Jarvis" });
          const moved = yield* Effect.flip(
            agents.moveEnvironment(id, { targetEnvironmentId: EnvironmentId.make("remote") }),
          );

          expect(renamed).toMatchObject({ name: "Jarvis", kind: "orchestrator" });
          expect(renamed.instructionsMd).toContain("You are **Jarvis**");
          expect(moved).toMatchObject({
            reason: "invalid",
            detail: "Jarvis stays on this machine and orchestrates across all linked environments.",
          });
        }),
      fresh(),
    ));

  it("can't be created through the agent-facing create tool", () => {
    const profile = { name: "Atlas", purpose: "Lead", instructionsMd: "Check every change." };

    expect(() => decodeAgentProfile({ ...profile, kind: "orchestrator" })).toThrow();
    expect(decodeAgentProfile(profile)).toEqual(profile);
  });

  it("get cross-project claims from the stored type, which an update can't change", () =>
    runApp(
      () =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const { db } = yield* SqliteDatabase;
          const lead = yield* agents.create({ path: temp.make("lead-"), name: "Scuttle" });
          const boss = yield* agents.create(orchestrator("Atlas"));
          yield* agents.update(lead.id, { name: "Orchestrator", ...{ kind: "orchestrator" } });

          const kindOf = (agentId: typeof lead.id) =>
            Effect.map(agents.getDetail(agentId), ({ primaryThread }) =>
              wrapPromptForThread({
                db,
                thread: primaryThread.thread,
                userPrompt: "Go",
                apiBaseUrl: "http://example.test",
                providerKind: "claude",
              }),
            );

          expect((yield* kindOf(lead.id)).agentKind).toBe("lead");
          expect((yield* kindOf(boss.id)).agentKind).toBe("orchestrator");
        }),
      fresh(),
    ));

  it("keep everything when the built-in agent of an older install becomes one", async () => {
    const dbPath = join(temp.make("scuttle-upgrade-"), "state.sqlite");
    let before: AgentDetail;
    await runApp(
      () =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const { db } = yield* SqliteDatabase;
          const { id } = yield* agents.create(orchestrator("Jarvis"));
          yield* agents.create({ path: temp.make("other-"), name: "Scuttle" });
          yield* agents.update(id, { pinned: true, checkInIntervalMinutes: 30 });
          yield* agents.createMemory(id, {
            category: "fact",
            title: "Build",
            content: "Run tests first",
          });
          yield* agents.writeScratchpad(id, { content: "Next step" });
          before = yield* agents.getDetail(id);
          rewindToDefaultAgentSchema(db, id);
        }),
      appOn(dbPath),
    );

    await runApp(
      () =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const upgraded = (yield* agents.list()).filter((agent) => agent.kind === "orchestrator");

          expect(upgraded).toHaveLength(1);
          const after = yield* agents.getDetail(upgraded[0]!.id);
          const { captain, captainSummary, ...thread } = after.primaryThread.thread;
          expect(captain).toMatchObject({
            legacyAgentId: upgraded[0]!.id,
            name: "Jarvis",
            pinned: true,
          });
          expect(captainSummary?.crewCount).toBe(0);
          expect({ ...after, primaryThread: { ...after.primaryThread, thread } }).toEqual(before);
          expect((yield* agents.readScratchpad(upgraded[0]!.id)).content).toBe("Next step");
          yield* agents.remove(upgraded[0]!.id);
        }),
      appOn(dbPath),
    );

    await runApp(
      () =>
        Effect.gen(function* () {
          const kinds = (yield* (yield* AgentService).list()).map((agent) => agent.kind);
          expect(kinds).toEqual(["lead"]);
        }),
      appOn(dbPath),
    );
  });

  it("keep their context when the No project folder is cleared", () =>
    runApp(
      (events) =>
        Effect.gen(function* () {
          const agents = yield* AgentService;
          const projects = yield* ProjectService;
          const { db } = yield* SqliteDatabase;
          const boss = yield* agents.create(orchestrator("Scuttle"));
          const thread = yield* (yield* ThreadService).createIdle({
            projectId: boss.projectId,
            title: "One",
            runtime: "local",
            branch: "main",
            modelSelection: boss.modelSelection,
          });
          writeGlobalAgentContext(db, { content: "Use shared labels" });
          for (const [title, content, pinned] of [
            ["Invariant", "Preserve golden files", true],
            ["Quartz parser", "Prefer token streams", false],
          ] as const)
            yield* agents.createMemory(boss.id, { category: "fact", title, content, pinned });
          yield* agents.writeScratchpad(boss.id, { content: "Review the changelog" });

          yield* projects.remove(boss.projectId);

          expect(readThreadById(db, thread.id)).toBeNull();
          expect(events).toContainEqual({ kind: "thread.deleted", threadId: thread.id });
          const detail = yield* agents.getDetail(boss.id);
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
            "Scope: Orchestrator (all projects, agents, and linked machines)",
          ])
            expect(prompt).toContain(text);
          expect(prompt).not.toContain("<scuttle_checkout>");
        }),
      fresh(),
    ));
});
