import { describe, expect, it } from "bun:test";
import type { Agent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as AgentService from "../../src/services/AgentService.ts";
import { outcome, recordClaudeTurns, useSharedApp } from "../support/sharedApp.ts";

describe("assignIssue with another agent as runner", () => {
  const { run, newProjectAgent } = useSharedApp("scuttle-run-");
  const { turns, nextTurn } = recordClaudeTurns();

  const makeProjectAgents = (names: ReadonlyArray<string>) =>
    run(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const { project, agent: seeded } = yield* newProjectAgent("run");
        const [first, ...rest] = names;
        const renamed = yield* agents.update(seeded.id, { name: first! });
        const extra: Array<Agent> = [];
        for (const other of rest)
          extra.push(yield* agents.create({ projectId: project.id, name: other }));
        return [renamed, ...extra];
      }),
    );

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
    const message = await outcome(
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
