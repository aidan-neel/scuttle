import { afterEach, describe, expect, it } from "bun:test";
import type { AgentDelegation, AgentDelegationKind, AgentModelRole } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { countReviewRounds } from "../../src/services/agent/reviewRounds.ts";
import { makeScriptedProbe, passingProbe } from "../support/completionProbes.ts";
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

const refusal = async (title: string, kind: AgentDelegationKind, role?: AgentModelRole) => {
  const result = await delegate(title, kind, role);
  if (result._tag === "Success") throw new Error(`${title} started, but it should be refused.`);
  return result.failure.message;
};

describe("completion checks", () => {
  it("settle PR work as needs_review when it shows no PR and no diff", async () => {
    const scripted = makeScriptedProbe({
      diff: { kind: "known", commitsAhead: 0, uncommittedFiles: 0 },
      pr: { kind: "none" },
    });
    crew = await makeCrewHarness({}, { completionProbe: scripted.probe });
    const worker = await started("Ship", "pr");
    crew.finish("Ship", "Done, all shipped.");

    await until(() => latest(worker)?.status === "needs_review");
    expect(latest(worker)?.resultSummary).toStartWith(
      "Needs review, because Scuttle could not verify the work:",
    );
    expect(latest(worker)?.resultSummary).toContain("no pull request link");
    expect(scripted.calls[0]).toMatchObject({ baseBranch: crew.project.defaultBranch });
    await until(() => crew.prompts.some((prompt) => prompt.includes("[needs_review] ")));
  });

  it("settle a claimed PR with failing checks as needs_review", async () => {
    const scripted = makeScriptedProbe({
      diff: { kind: "known", commitsAhead: 1, uncommittedFiles: 0 },
      pr: { kind: "found", url: PR_URL, state: "open", failedChecks: 1, pendingChecks: 0 },
    });
    crew = await makeCrewHarness({}, { completionProbe: scripted.probe });
    const worker = await started("Fix", "task");
    crew.finish("Fix", `Opened ${PR_URL}.`);

    await until(() => latest(worker)?.status === "needs_review");
    expect(latest(worker)?.resultSummary).toContain(`1 check failed on ${PR_URL}.`);
    expect(scripted.calls[0]?.prUrl).toBe(PR_URL);
  });

  it("move the linked issue to in_review when its worker needs review", async () => {
    crew = await makeCrewHarness(
      {},
      {
        completionProbe: makeScriptedProbe({
          diff: { kind: "known", commitsAhead: 1, uncommittedFiles: 0 },
          pr: { kind: "found", url: PR_URL, state: "open", failedChecks: 1, pendingChecks: 0 },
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
      pr: { kind: "found", url: PR_URL, state: "open", failedChecks: 3, pendingChecks: 0 },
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
      pr: { kind: "none" },
    });
    crew = await makeCrewHarness({}, { completionProbe: scripted.probe });
    const worker = await started("Look", "task");
    crew.finish("Look");

    await until(() => latest(worker)?.status === "completed");
    expect(scripted.calls).toEqual([]);
  });
});

describe("review rounds", () => {
  it("refuse a review round past the cap", async () => {
    crew = await makeCrewHarness({}, { crewLimits: { maxReviewRounds: 2 } });
    await started("Review one", "review");
    await started("Review two", "task", "review");
    await started("Build", "task");

    const message = await refusal("Review three", "review");
    expect(message).toContain("already ran 2 review rounds, the limit for one request (2)");
    expect(message).toContain("starts over when the user sends a new message");
    expect(message).not.toContain("restart");
  });

  it("name a single round in the singular", async () => {
    crew = await makeCrewHarness({}, { crewLimits: { maxReviewRounds: 1 } });
    await started("Review one", "review");

    expect(await refusal("Review two", "review")).toContain("already ran 1 review round,");
  });

  it("start the count over on the user's next message", async () => {
    crew = await makeCrewHarness({}, { crewLimits: { maxReviewRounds: 1 } });
    await started("Review one", "review");
    await refusal("Review two", "review");

    await Bun.sleep(5);
    await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "Fix the last finding" }));

    expect(countReviewRounds(crew.db, crew.agent.primaryThreadId)).toBe(0);
    await started("Review three", "review");
  });

  it("count every seat of one panel as one round", async () => {
    crew = await makeCrewHarness();
    const first = await started("Seat one", "review");
    const second = await started("Seat two", "review");
    expect(countReviewRounds(crew.db, crew.agent.primaryThreadId)).toBe(2);

    crew.db
      .query("UPDATE agent_delegations SET batch_id = 'panel-1' WHERE id IN (?, ?)")
      .run(first.id, second.id);
    expect(countReviewRounds(crew.db, crew.agent.primaryThreadId)).toBe(1);
  });
});

describe("crew spending cap", () => {
  it("refuse a new worker once the request's workers spent the cap", async () => {
    crew = await makeCrewHarness({}, { crewLimits: { crewMaxCostUsd: 3 } });
    const spender = await started("Spender", "task");
    crew.finish("Spender");
    await until(() => latest(spender)?.status === "completed");
    crew.db.query("UPDATE turns SET cost_usd = 4 WHERE thread_id = ?").run(spender.childThreadId);

    const message = await refusal("Another", "task");
    expect(message).toContain("spent $4.00 of the $3.00 crew cap");
    expect(message).toContain("next message starts a fresh crew budget");
    expect(message).not.toContain("restart");
  });
});
