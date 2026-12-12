import { describe, expect, it } from "bun:test";
import type { AgentIssue, UpdateIssueInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as AgentService from "../../src/services/AgentService.ts";
import { recordClaudeTurns, useSharedApp } from "../support/sharedApp.ts";

describe("issue update activity", () => {
  const { run, newProjectAgent } = useSharedApp("scuttle-act-");
  const { turns, nextTurn } = recordClaudeTurns();

  const scenario = (patchesFor: (related: AgentIssue) => ReadonlyArray<UpdateIssueInput>) =>
    run(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const { agent } = yield* newProjectAgent("act");
        const related = yield* agents.createIssue(agent.id, { title: "Related" });
        const created = turns.length;
        const issue = yield* agents.createIssue(agent.id, {
          title: "Old",
          labels: ["storage"],
          assignee: { kind: "agent", agentId: agent.id },
        });
        yield* Effect.promise(() => nextTurn(created));
        const baseline = (yield* agents.listIssueActivities(agent.id, issue.id)).length;
        const turnsBefore = turns.length;
        for (const patch of patchesFor(related))
          yield* agents.updateIssue(agent.id, issue.id, patch);
        const activities = yield* agents.listIssueActivities(agent.id, issue.id);
        if (activities.length > baseline) yield* Effect.promise(() => nextTurn(turnsBefore));
        else yield* Effect.promise(() => Bun.sleep(50));
        return {
          related,
          added: activities.slice(baseline),
          newTurns: turns.slice(turnsBefore),
        };
      }),
    );

  it("names each changed field in one activity row and tells the assigned agent", async () => {
    const { added, newTurns, related } = await scenario((related) => [
      {
        title: "New",
        description: "More detail",
        dueDate: "2026-12-11",
        relatedIssueId: related.id,
        labels: ["storage", "uploads"],
      },
    ]);
    expect(added).toHaveLength(1);
    expect(added[0]?.body).toBe(
      `Renamed from "Old" to "New". Edited the description. Set the due date to 2026-12-11. Linked ${related.key}. Added label uploads.`,
    );
    expect(newTurns).toHaveLength(1);
    expect(newTurns[0]?.prompt).toContain('Renamed from "Old" to "New".');
  });

  it("records nothing and sends no turn when the labels or title did not change", async () => {
    const { added, newTurns } = await scenario(() => [
      { labels: ["storage"] },
      { title: "Old", description: "" },
    ]);
    expect(added).toEqual([]);
    expect(newTurns).toEqual([]);
  });
});
