/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { AgentDelegation, Thread, ThreadStatus, ThreadTurn } from "@scuttle/contracts";
import { AgentDelegationId, ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import {
  buildCrewLifecycleLines,
  describeCrewLine,
  groupDelegationsByTurn,
} from "../../../src/components/agents/crewModel.ts";
import { resolveWaitingOn } from "../../../src/components/thread/waitingOn.ts";
import {
  createInitialWorkspaceState,
  reduceWorkspaceState,
  type WorkspaceState,
} from "../../../src/lib/workspaceReducer.ts";

const PARENT = ThreadId.make("captain");

const delegation = (
  number: number,
  createdAt: string,
  status: AgentDelegation["status"] = "running",
): AgentDelegation => ({
  id: AgentDelegationId.make(`d${number}`),
  parentThreadId: PARENT,
  childThreadId: ThreadId.make(`child-${number}`),
  key: `SCUT-${number}`,
  role: "medium",
  kind: "task",
  title: `Task ${number}`,
  brief: "Brief",
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "opus" },
  status,
  bounceCount: 0,
  maxBounces: 3,
  createdAt,
});

const FIRST_TURN = [delegation(1, "2026-11-29T10:00:10Z"), delegation(2, "2026-11-29T10:00:20Z")];
const SECOND_TURN = [delegation(3, "2026-11-29T11:00:10Z"), delegation(4, "2026-11-29T11:00:20Z")];

const turn = (id: string, startedAt: string, status: ThreadTurn["status"] = "completed") => ({
  id: TurnId.make(id),
  startedAt,
  status,
});

const TURNS = [turn("t1", "2026-11-29T10:00:00Z"), turn("t2", "2026-11-29T11:00:00Z")];

const push = (state: WorkspaceState, ...delegations: ReadonlyArray<AgentDelegation>) =>
  delegations.reduce(
    (next, item) =>
      reduceWorkspaceState(next, {
        kind: "push",
        event: { kind: "agent.delegation.upserted", delegation: item },
      }),
    state,
  );

const listed = (
  state: WorkspaceState,
  turns: ReadonlyArray<Pick<ThreadTurn, "status">> = TURNS,
) => {
  const waiting = resolveWaitingOn({
    thread: { id: PARENT },
    turns,
    links: state.delegationLinks,
  });
  return waiting === null ? null : waiting.running.map((worker) => worker.label);
};

const fourWorkers = () => push(createInitialWorkspaceState(), ...FIRST_TURN, ...SECOND_TURN);

describe("the conversation's waiting line", () => {
  test("lists the workers of every turn, oldest first", () => {
    expect(listed(fourWorkers())).toEqual(["SCUT-1", "SCUT-2", "SCUT-3", "SCUT-4"]);
  });

  test("drops a settled worker and keeps the rest from both turns", () => {
    const state = push(fourWorkers(), { ...FIRST_TURN[1]!, status: "completed" });
    expect(listed(state)).toEqual(["SCUT-1", "SCUT-3", "SCUT-4"]);
  });

  test("hides during the agent's own turn and returns with the full list", () => {
    const state = fourWorkers();
    const next = turn("t3", "2026-11-29T12:00:00Z", "running");
    expect(listed(state, [...TURNS, next])).toBeNull();
    expect(listed(state, [...TURNS, { ...next, status: "completed" }])).toEqual([
      "SCUT-1",
      "SCUT-2",
      "SCUT-3",
      "SCUT-4",
    ]);
  });

  test("keeps the order after a reload delivers the links newest first", () => {
    const live = fourWorkers();
    const reloaded = reduceWorkspaceState(createInitialWorkspaceState(), {
      kind: "delegationLinksLoaded",
      syncEpoch: 0,
      links: live.delegationLinks,
    });
    expect(listed(reloaded)).toEqual(["SCUT-1", "SCUT-2", "SCUT-3", "SCUT-4"]);
  });
});

const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "opus",
} as const;

const captain: Thread = {
  id: PARENT,
  projectId: ProjectId.make("project"),
  projectName: "Project",
  title: "Captain",
  runtime: "local",
  branch: "main",
  cwd: "/tmp/project",
  modelSelection: MODEL,
  runtimeMode: "full-access",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-11-29T09:00:00Z",
  updatedAt: "2026-11-29T09:00:00Z",
};

const reply = (status: ThreadTurn["status"], origin?: ThreadTurn["origin"]): ThreadTurn => ({
  ...turn("reply", "2026-11-29T12:00:00Z", status),
  ...(origin === undefined ? {} : { origin }),
  threadId: PARENT,
  userMessage: "Question or message",
  assistantMessage: "",
  thinkingText: "",
  modelSelection: MODEL,
  activities: [],
  approvals: [],
});

/** Whether the line shows after each push the server sends for one turn, in its order. */
const shownThroughTurn = (origin?: ThreadTurn["origin"]) => {
  const threadPush = (status: ThreadStatus) =>
    ({ kind: "thread.upserted", thread: { ...captain, status } }) as const;
  const pushes = [
    threadPush({ kind: "running", startedAt: "2026-11-29T12:00:00Z", phase: "thinking" }),
    { kind: "turn.upserted", turn: reply("running", origin) },
    threadPush({ kind: "idle" }),
    { kind: "turn.upserted", turn: reply("completed", origin) },
  ] as const;
  let state = reduceWorkspaceState(
    push(createInitialWorkspaceState(), { ...FIRST_TURN[0]!, status: "waiting_parent" }),
    {
      kind: "threadDetailLoaded",
      detail: { thread: captain, turns: [{ ...reply("completed"), id: TurnId.make("t1") }] },
    },
  );
  return pushes.map((event) => {
    state = reduceWorkspaceState(state, { kind: "push", event });
    const detail = state.threadDetails[PARENT]!;
    return (
      resolveWaitingOn({
        thread: detail.thread,
        turns: detail.turns,
        links: state.delegationLinks,
      }) !== null
    );
  });
};

describe("the waiting line while the agent runs a turn", () => {
  test("stays through every push of a hidden turn that answers a worker", () => {
    expect(shownThroughTurn("bounce")).toEqual([true, true, true, true]);
  });

  test.each([undefined, "system", "agent"] as const)(
    "hides while a visible turn with origin %p runs",
    (origin) => {
      expect(shownThroughTurn(origin)).toEqual([true, false, false, true]);
    },
  );
});

describe("history lines under earlier messages", () => {
  test("say workers started or settled, and never that anything is waiting", () => {
    const crew = [
      { ...FIRST_TURN[0]!, status: "waiting_parent" as const },
      FIRST_TURN[1]!,
      { ...SECOND_TURN[0]!, status: "completed" as const },
      SECOND_TURN[1]!,
    ];
    const text = [...groupDelegationsByTurn(TURNS, crew)].map(([turnId, group]) => [
      turnId,
      buildCrewLifecycleLines(group).map(
        (line) => `${line.members.map((m) => m.label).join(" ")} ${describeCrewLine(line)}`,
      ),
    ]);
    expect(text).toEqual([
      ["t1", ["SCUT-1 SCUT-2 started"]],
      ["t2", ["SCUT-3 finished", "SCUT-4 started"]],
    ]);
  });
});
