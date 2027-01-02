import { expect, test } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import { agentStatusIn } from "../../../src/components/shell/AgentRow.tsx";
import {
  createInitialWorkspaceState,
  type WorkspaceState,
} from "../../../src/lib/workspaceReducer.ts";
import {
  linkOf,
  makeAgent,
  makeDelegation,
  makeThread,
  TEST_TIME,
} from "../../support/workspaceFixtures.ts";

const captain = makeAgent("captain", "t-captain");
const other = makeAgent("other", "t-other");

const link = (parent: string, child: string) =>
  linkOf(
    makeDelegation(`${parent}-${child}`, {
      parentThreadId: ThreadId.make(parent),
      childThreadId: ThreadId.make(child),
    }),
  );

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  agents: [captain, other],
  threads: [
    makeThread("t-captain"),
    makeThread("t-other"),
    ...["w-1", "w-2", "w-3"].map((id) =>
      makeThread(id, { status: { kind: "running", phase: "working", startedAt: TEST_TIME } }),
    ),
  ],
  delegationLinks: [link("t-captain", "w-1"), link("t-other", "w-2"), link("t-captain", "w-3")],
};

test("each agent's status counts only its own workers and follows their changes", () => {
  expect(agentStatusIn(state, captain)).toEqual({ kind: "working", activeDelegations: 2 });
  expect(agentStatusIn(state, other)).toEqual({ kind: "working", activeDelegations: 1 });

  const finished = { ...state, delegationLinks: state.delegationLinks.slice(0, 1) };
  expect(agentStatusIn(finished, captain)).toEqual({ kind: "working", activeDelegations: 1 });
  expect(agentStatusIn(finished, other)).toEqual({ kind: "idle" });
});
