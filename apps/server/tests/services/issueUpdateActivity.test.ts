import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { AgentIssue, UpdateIssueInput } from "@scuttle/contracts";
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

describe("issue update activity", () => {
  let root = "";
  let repoCount = 0;
  let runtime: ManagedRuntime.ManagedRuntime<Layer.Success<AppLayer>, Layer.Error<AppLayer>>;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  const turns: Array<HarnessTurnInput> = [];

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-act-")));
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

  const scenario = (patchesFor: (related: AgentIssue) => ReadonlyArray<UpdateIssueInput>) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const agents = yield* AgentService.AgentService;
        const name = `act${repoCount++}`;
        const project = yield* projects.create({ path: makeTempGitRepo(root, name), name });
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const related = yield* agents.createIssue(agent.id, { title: "Related" });
        const issue = yield* agents.createIssue(agent.id, {
          title: "Old",
          labels: ["storage"],
          assignee: { kind: "agent", agentId: agent.id },
        });
        yield* Effect.promise(() => Bun.sleep(50));
        const baseline = (yield* agents.listIssueActivities(agent.id, issue.id)).length;
        const turnsBefore = turns.length;
        for (const patch of patchesFor(related))
          yield* agents.updateIssue(agent.id, issue.id, patch);
        yield* Effect.promise(() => Bun.sleep(50));
        const activities = yield* agents.listIssueActivities(agent.id, issue.id);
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
