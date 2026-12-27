import { afterEach, describe, expect, it } from "bun:test";
import type { AgentDelegation, AgentDelegationKind, AgentModelRole } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import {
  readDelegationByDelegationId,
  readIssueById,
} from "../../src/services/agent/agentWorkStore.ts";
import { foundPr, makeScriptedProbe, passingProbe } from "../support/completionProbes.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const PR_URL = "https://github.com/acme/crew/pull/12";

let crew: CrewHarness;
afterEach(() => crew.dispose());

const latest = (worker: AgentDelegation) => readDelegationByDelegationId(crew.db, worker.id);

const delegate = (title: string, kind: AgentDelegationKind, role: AgentModelRole = "small") =>
  crew.run(
    Effect.result(
      crew.agents.delegateTask(crew.agent.id, {
        role,
        kind,
        title,
        brief: title,
        runtime: "local",
      }),
    ),
  );

const started = async (title: string, kind: AgentDelegationKind, role?: AgentModelRole) => {
  const result = await delegate(title, kind, role);
  if (result._tag === "Failure") throw new Error(result.failure.message);
  return result.success;
};

describe("completion checks", () => {
  it("settle PR work as needs_review when it shows no PR and no diff", async () => {
    const scripted = makeScriptedProbe({
      diff: { kind: "known", commitsAhead: 0, uncommittedFiles: 0 },
      pr: { kind: "none", branch: "feat/widgets" },
    });
    crew = await makeCrewHarness({}, { completionProbe: scripted.probe });
    const worker = await started("Ship", "pr");
    crew.finish("Ship", "Done, all shipped.");

    await until(() => latest(worker)?.status === "needs_review");
    expect(latest(worker)?.resultSummary).toStartWith(
      "Needs review, because Scuttle could not verify the work:",
    );
    expect(latest(worker)?.resultSummary).toContain("No open pull request exists");
    expect(scripted.calls[0]).toMatchObject({ baseBranch: crew.project.defaultBranch });
    await until(() => crew.prompts.some((prompt) => prompt.includes("[needs_review] ")));
  });

  it("complete PR work whose report links no PR when its branch has a green one", async () => {
    const scripted = makeScriptedProbe({
      diff: { kind: "known", commitsAhead: 1, uncommittedFiles: 0 },
      pr: foundPr(PR_URL),
    });
    crew = await makeCrewHarness({}, { completionProbe: scripted.probe });
    const issue = await crew.createIssue();
    const worker = await crew.delegate("Ship", issue.id);
    crew.db.query("UPDATE agent_delegations SET kind = 'pr' WHERE id = ?").run(worker.id);
    crew.finish("Ship", "Done, all shipped.");

    await until(() => latest(worker)?.status === "completed");
    expect(latest(worker)?.prUrl).toBe(PR_URL);
    expect(readIssueById(crew.db, crew.agent.id, issue.id)).toMatchObject({
      prUrl: PR_URL,
      prNumber: 12,
    });
  });

  it("settle a claimed PR with failing checks as needs_review", async () => {
    const scripted = makeScriptedProbe({
      diff: { kind: "known", commitsAhead: 1, uncommittedFiles: 0 },
      pr: foundPr(PR_URL, { failedChecks: 1 }),
    });
    crew = await makeCrewHarness({}, { completionProbe: scripted.probe });
    const worker = await started("Fix", "task");
    crew.finish("Fix", `Opened ${PR_URL}.`);

    await until(() => latest(worker)?.status === "needs_review");
    expect(latest(worker)?.resultSummary).toContain(`1 check failed on ${PR_URL}.`);
    expect(scripted.calls[0]?.claimedPrUrl).toBe(PR_URL);
  });

  it("move the linked issue to in_review when its worker needs review", async () => {
    crew = await makeCrewHarness(
      {},
      {
        completionProbe: makeScriptedProbe({
          diff: { kind: "known", commitsAhead: 1, uncommittedFiles: 0 },
          pr: foundPr(PR_URL, { failedChecks: 1 }),
        }).probe,
      },
    );
    const issue = await crew.createIssue();
    const worker = await crew.delegate("Fix", issue.id);
    crew.finish("Fix", `Opened ${PR_URL}.`);

    await until(() => latest(worker)?.status === "needs_review");
    expect(crew.issueState(issue.id)).toBe("in_review");
  });

  it("leave a reviewer that links the PR it reviewed unchecked", async () => {
    const scripted = makeScriptedProbe({
      diff: { kind: "known", commitsAhead: 0, uncommittedFiles: 0 },
      pr: foundPr(PR_URL, { failedChecks: 3 }),
    });
    crew = await makeCrewHarness({}, { completionProbe: scripted.probe });
    const reviewer = await started("Review", "task", "review");
    crew.finish("Review", `Reviewed ${PR_URL}: two bugs.`);

    await until(() => latest(reviewer)?.status === "completed");
    expect(scripted.calls).toEqual([]);
  });

  it("complete PR work whose PR is open with passing checks", async () => {
    crew = await makeCrewHarness({}, { completionProbe: passingProbe });
    const worker = await started("Ship", "pr");
    crew.finish("Ship", `Opened ${PR_URL}.`);

    await until(() => latest(worker)?.status === "completed");
    expect(latest(worker)?.resultSummary).not.toContain("Needs review");
  });

  it("complete plain task work without checking anything", async () => {
    const scripted = makeScriptedProbe({
      diff: { kind: "known", commitsAhead: 0, uncommittedFiles: 0 },
      pr: { kind: "none", branch: "feat/widgets" },
    });
    crew = await makeCrewHarness({}, { completionProbe: scripted.probe });
    const worker = await started("Look", "task");
    crew.finish("Look");

    await until(() => latest(worker)?.status === "completed");
    expect(scripted.calls).toEqual([]);
  });
});

describe("no request caps", () => {
  it("start any number of review rounds in one request", async () => {
    crew = await makeCrewHarness();
    const rounds = [];
    for (let round = 1; round <= 6; round += 1)
      rounds.push(await started(`Review ${round}`, round % 2 === 0 ? "task" : "review", "review"));

    expect(rounds.map((worker) => latest(worker)?.status)).toEqual(Array(6).fill("running"));
  });

  it("start new workers however much the request's workers spent", async () => {
    crew = await makeCrewHarness();
    const spender = await started("Spender", "task");
    crew.finish("Spender");
    await until(() => latest(spender)?.status === "completed");
    crew.db
      .query("UPDATE turns SET cost_usd = 10000 WHERE thread_id = ?")
      .run(spender.childThreadId);

    const another = await started("Another", "task");
    expect(latest(another)?.status).toBe("running");
  });
});
