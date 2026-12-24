import { afterEach, describe, expect, it } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { ChecksWait } from "../../src/services/agent/checksHold.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { countHeldWorkers, isPrHeldForThread } from "../../src/services/agent/workerHold.ts";
import { foundPr, makeScriptedProbe } from "../support/completionProbes.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const PR_URL = "https://github.com/acme/crew/pull/12";
const WAIT: ChecksWait = { totalMs: 60_000, startMs: 0, pollMs: 5 };
const diff = { kind: "known", commitsAhead: 1, uncommittedFiles: 0 } as const;
const running = { diff, pr: foundPr(PR_URL, { pendingChecks: 2 }) };
const green = { diff, pr: foundPr(PR_URL) };
const red = { diff, pr: foundPr(PR_URL, { failedChecks: 1 }) };

let crew: CrewHarness;
afterEach(() => crew.dispose(), 15_000);

const latest = (worker: AgentDelegation) => readDelegationByDelegationId(crew.db, worker.id);

const watchPr = (threadId: ThreadId) =>
  crew.db
    .query(
      `INSERT INTO pr_watches (id, thread_id, project_id, forge, repo, pr_number, url, title, until_mode, status, created_at, updated_at)
       VALUES (?1, ?1, ?2, 'github', 'acme/crew', 12, ?3, '', 'checks', 'watching', '2026-12-01', '2026-12-01')`,
    )
    .run(threadId, crew.project.id, PR_URL);

const watchStatus = (threadId: ThreadId) =>
  crew.db
    .query<{ status: string }, [string]>("SELECT status FROM pr_watches WHERE thread_id = ?")
    .get(threadId)?.status;

const holdOne = async (limits: Parameters<typeof makeCrewHarness>[0] = {}) => {
  const scripted = makeScriptedProbe(running);
  crew = await makeCrewHarness(limits, { completionProbe: scripted.probe, checksWait: WAIT });
  const worker = await crew.delegate("Ship");
  crew.finish("Ship", `Opened ${PR_URL}.`);
  await until(() => scripted.calls.length > 1);
  return { scripted, worker };
};

describe("a worker held for its PR's checks", () => {
  it("keeps its lead asleep until CI ends, then wakes it once", async () => {
    const { scripted, worker } = await holdOne();
    watchPr(worker.childThreadId);
    watchPr(crew.agent.primaryThreadId);
    expect(latest(worker)).toMatchObject({ status: "running", prUrl: PR_URL });
    expect(isPrHeldForThread(crew.db, crew.agent.primaryThreadId, PR_URL)).toBe(true);
    expect(isPrHeldForThread(crew.db, worker.childThreadId, `${PR_URL}/files`)).toBe(true);
    expect(await crew.wakeups()).toHaveLength(0);

    scripted.set(green);
    await until(() => latest(worker)?.status === "completed");
    await until(async () => (await crew.wakeups()).length === 1);
    expect(isPrHeldForThread(crew.db, crew.agent.primaryThreadId, PR_URL)).toBe(false);
    expect(watchStatus(crew.agent.primaryThreadId)).toBe("settled");
    expect(watchStatus(worker.childThreadId)).toBe("settled");
  }, 15_000);

  it("settles on a failed check and leaves the worker's own watch to wake it", async () => {
    const { scripted, worker } = await holdOne();
    watchPr(worker.childThreadId);
    scripted.set(red);

    await until(() => latest(worker)?.status === "needs_review");
    expect(latest(worker)?.resultSummary).toContain(`1 check failed on ${PR_URL}.`);
    expect(watchStatus(worker.childThreadId)).toBe("watching");
  }, 15_000);

  it("frees its slot for another worker", async () => {
    const { worker } = await holdOne({ maxActiveWorkers: 1 });
    expect(countHeldWorkers(crew.db)).toBe(1);

    const next = await crew.delegate("Next");
    expect(latest(next)?.status).toBe("running");
    const third = await crew.delegate("Third");
    expect(latest(third)?.status).toBe("queued");

    const followUp = await crew.run(
      Effect.result(crew.agents.messageDelegation(worker.id, "Also bump the version.")),
    );
    expect(followUp._tag).toBe("Failure");
  }, 15_000);
});
