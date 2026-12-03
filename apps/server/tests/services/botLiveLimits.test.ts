import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { Agent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import { type CrewLimits, DEFAULT_CREW_LIMITS } from "../../src/serverLimits.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { DELEGATION_WAKEUP_PROMPT } from "../../src/services/agent/agentDelegationWakeup.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";

const LOW_CAPS: CrewLimits = {
  workerMaxTurns: 10,
  workerMaxCostUsd: 1,
  crewMaxCostUsd: 1,
  maxReviewRounds: 1,
};

describe("bot live limits", () => {
  let root = "";
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  const prompts: Array<string> = [];

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-bll-")));
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      prompts.push(input.prompt);
      input.emit({ kind: "session", providerSessionId: "session-1" });
      return { finalText: "done" };
    });
  });

  afterAll(() => {
    spy.mockRestore();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  const boot = (crewLimits: CrewLimits) =>
    ManagedRuntime.make(
      makeAppLayer(
        {
          dbPath: NodePath.join(root, "scuttle.db"),
          dataDir: root,
          worktreeRoot: NodePath.join(root, "worktrees"),
          seedCwdProject: false,
          crewLimits,
        },
        undefined,
        { enableCheckInScheduler: false, wakeupDebounceMs: 15 },
      ),
    );

  const settle = (done: () => boolean = () => true) =>
    Effect.gen(function* () {
      const { db } = yield* Sqlite.SqliteDatabase;
      for (let end = Date.now() + 5_000; Date.now() < end; yield* Effect.sleep(10)) {
        const busy = db
          .query(
            `SELECT 1 FROM threads WHERE json_extract(status_json, '$.kind') = 'running'
             UNION ALL SELECT 1 FROM turns WHERE status = 'running' LIMIT 1`,
          )
          .get();
        if (busy === null && done()) return;
      }
      throw new Error("Turns never settled.");
    });

  const send = (agent: Agent, prompt: string) =>
    Effect.gen(function* () {
      const agents = yield* AgentService.AgentService;
      yield* agents.sendTurn(agent.id, { prompt });
      yield* settle();
      return prompts.findLast((sent) => sent.endsWith(prompt)) ?? "";
    });

  const wake = (agent: Agent, prompt: string) =>
    Effect.gen(function* () {
      const threads = yield* ThreadService.ThreadService;
      yield* threads.dispatchTurn(agent.primaryThreadId, { prompt }, { origin: "system" });
      yield* settle();
      return prompts.findLast((sent) => sent.endsWith(prompt)) ?? "";
    });

  it("shows the live caps, refreshes them after a restart with other caps, and again when the request's spend changes", async () => {
    const before = boot(LOW_CAPS);
    const { agent, first } = await before.runPromise(
      Effect.gen(function* () {
        const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
          p.create({ path: makeTempGitRepo(root, "limits"), name: "limits" }),
        );
        const agents = yield* AgentService.AgentService;
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        return { agent, first: yield* send(agent, "Review the fix.") };
      }),
    );
    await before.dispose();

    const after = boot(DEFAULT_CREW_LIMITS);
    const result = await after.runPromise(
      Effect.gen(function* () {
        const resumed = yield* send(agent, "Try the review again.");
        const quiet = yield* send(agent, "Any news?");
        const agents = yield* AgentService.AgentService;
        const worker = yield* agents.delegateTask(agent.id, {
          role: "small",
          kind: "task",
          title: "Spender",
          brief: "Spend",
          runtime: "local",
        });
        yield* settle(() => prompts.some((sent) => sent.endsWith(DELEGATION_WAKEUP_PROMPT)));
        const { db } = yield* Sqlite.SqliteDatabase;
        db.query("UPDATE turns SET cost_usd = 2 WHERE thread_id = ?").run(worker.childThreadId);
        const spent = yield* wake(agent, "Worker settled.");
        const nextRequest = yield* send(agent, "Next task.");
        return { resumed, quiet, spent, nextRequest };
      }),
    );
    await after.dispose();

    expect(first).toContain("<scuttle_limits>");
    expect(first).toContain("- Crew cost cap per request: $1.00");
    expect(first).toContain("- Review rounds per request: 1");
    expect(first.indexOf("<scuttle_limits>")).toBeLessThan(
      first.indexOf("<scuttle_agent_context>"),
    );

    expect(result.resumed).toContain("They replace any limit, cap, or refusal from earlier turns");
    expect(result.resumed).toContain("- Worker cost cap: $25.00");
    expect(result.resumed).toContain("- Worker turn cap: 500");
    expect(result.resumed).toContain("- Crew cost cap per request: $150.00");
    expect(result.resumed).toContain("- Review rounds per request: 3");
    expect(result.resumed).not.toContain("$1.00");

    expect(result.quiet).toBe("Any news?");
    expect(result.spent).toContain(
      "This request so far: workers spent $2.00, 0 review rounds used.",
    );
    expect(result.spent).not.toContain("<scuttle_agent_context>");
    expect(result.nextRequest).toContain("This request so far: workers spent $0.00");
  }, 30_000);
});
