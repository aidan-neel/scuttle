import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { Agent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;

describe("assignIssue with another agent as runner", () => {
  let root = "";
  let repoCount = 0;
  let runtime: ManagedRuntime.ManagedRuntime<Layer.Success<AppLayer>, Layer.Error<AppLayer>>;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  const turns: Array<HarnessTurnInput> = [];

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-run-")));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: NodePath.join(root, "state.sqlite"),
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      turns.push(input);
      return { finalText: "ok", usage: { inputTokens: 1, outputTokens: 1 } };
    });
  });

  afterAll(async () => {
    spy.mockRestore();
    await runtime.dispose();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<AppLayer>>) =>
    runtime.runPromise(effect);

  const errorOf = async (promise: Promise<unknown>): Promise<string> =>
    promise.then(
      () => "no error",
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    );

  const makeProjectAgents = (names: ReadonlyArray<string>) =>
    run(
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const agents = yield* AgentService.AgentService;
        const name = `run${repoCount++}`;
        const project = yield* projects.create({ path: makeTempGitRepo(root, name), name });
        const [first, ...rest] = names;
        const seeded = (yield* agents.list()).find((agent) => agent.projectId === project.id)!;
        const renamed = yield* agents.update(seeded.id, { name: first! });
        const extra: Array<Agent> = [];
        for (const other of rest)
          extra.push(yield* agents.create({ projectId: project.id, name: other }));
        return [renamed, ...extra];
      }),
    );

  const nextTurn = async (from: number): Promise<HarnessTurnInput> => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const turn = turns[from];
      if (turn) return turn;
      await Bun.sleep(10);
    }
    throw new Error("No agent turn started.");
  };

  it("keeps the owner, assigns the runner, and sends the turn to the runner's thread", async () => {
    const [harbor, quill] = (await makeProjectAgents(["Harbor", "Quill"])) as [Agent, Agent];
    const from = turns.length;
    const result = await run(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const issue = yield* agents.createIssue(harbor.id, { title: "Ship it" });
        const assigned = yield* agents.assignIssue(harbor.id, issue.id, {
          mode: "agent",
          agentId: quill.id,
        });
        const harborIssues = yield* agents.listIssues(harbor.id);
        return { assigned, harborIssues };
      }),
    );
    if (result.assigned.mode !== "agent") throw new Error("unexpected mode");
    expect(result.assigned.issue.agentId).toBe(harbor.id);
    expect(result.assigned.issue.assignee).toEqual({ kind: "agent", agentId: quill.id });
    expect(result.assigned.issue.assignedThreadId).toBe(quill.primaryThreadId);
    expect(result.assigned.turn.threadId).toBe(quill.primaryThreadId);
    expect(result.harborIssues.map((issue) => issue.id)).toContain(result.assigned.issue.id);
    const turn = await nextTurn(from);
    expect(turn.prompt).toContain("Ship it");
  });

  it("defaults to the path agent when no runner is given", async () => {
    const [harbor] = (await makeProjectAgents(["Harbor"])) as [Agent];
    const result = await run(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const issue = yield* agents.createIssue(harbor.id, { title: "Solo" });
        return yield* agents.assignIssue(harbor.id, issue.id, { mode: "agent" });
      }),
    );
    if (result.mode !== "agent") throw new Error("unexpected mode");
    expect(result.issue.assignee).toEqual({ kind: "agent", agentId: harbor.id });
    expect(result.turn.threadId).toBe(harbor.primaryThreadId);
  });

  it("rejects a runner from a different project", async () => {
    const [harbor] = (await makeProjectAgents(["Harbor"])) as [Agent];
    const [stranger] = (await makeProjectAgents(["Stranger"])) as [Agent];
    const message = await errorOf(
      run(
        Effect.gen(function* () {
          const agents = yield* AgentService.AgentService;
          const issue = yield* agents.createIssue(harbor.id, { title: "Cross" });
          return yield* agents.assignIssue(harbor.id, issue.id, {
            mode: "agent",
            agentId: stranger.id,
          });
        }),
      ),
    );
    expect(message).toContain("same project");
  });
});
