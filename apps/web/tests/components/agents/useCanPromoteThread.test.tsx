import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import type { DelegationLink } from "@scuttle/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);

let state: WorkspaceState = createInitialWorkspaceState();
let originals: object;
let hook: typeof import("../../../src/components/agents/useCanPromoteThread.ts");

beforeAll(async () => {
  originals = { ...(await import(WORKSPACE)) };
  await mock.module(WORKSPACE, () => ({
    ...originals,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  hook = await import("../../../src/components/agents/useCanPromoteThread.ts");
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals);
});

const canPromote = (threadId: string, next: Partial<WorkspaceState>, projectId = "p1") => {
  state = { ...createInitialWorkspaceState(), ...next };
  const Probe = () => (
    <p>{String(hook.useCanPromoteThread({ id: threadId, projectId } as never))}</p>
  );

  return renderToStaticMarkup(<Probe />).includes("true");
};

describe("useCanPromoteThread", () => {
  test("allows a plain thread", () => {
    expect(canPromote("t1", {})).toBe(true);
  });

  test("blocks a Bot's home thread", () => {
    expect(canPromote("t1", { agentThreadIds: new Set(["t1"]) })).toBe(false);
  });

  test("blocks a delegated worker's thread, however the delegation was loaded", () => {
    const link = { childThreadId: "t1" } as DelegationLink;

    expect(canPromote("t1", { delegationLinks: [link] })).toBe(false);
    expect(
      canPromote("t1", { threadDelegations: { parent: [{ childThreadId: "t1" }] as never } }),
    ).toBe(false);
    expect(canPromote("t2", { delegationLinks: [link] })).toBe(true);
  });

  test("blocks a thread in the scratch project, matching the server guard", () => {
    const projects = [
      { id: "scratch", isScratch: true },
      { id: "p1", isScratch: false },
    ] as never;

    expect(canPromote("t1", { projects }, "scratch")).toBe(false);
    expect(canPromote("t1", { projects }, "p1")).toBe(true);
  });
});
