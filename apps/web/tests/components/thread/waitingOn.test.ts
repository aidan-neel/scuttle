/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { DelegationLink, ThreadStatus, ThreadTurn } from "@scuttle/contracts";
import { AgentDelegationId, ApprovalId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import {
  describeWaitingOn,
  listWorkers,
  resolveWaitingOn,
} from "../../../src/components/thread/waitingOn.ts";

const PARENT = ThreadId.make("captain");

const link = (
  id: string,
  status: DelegationLink["status"] = "running",
  overrides: Partial<DelegationLink> = {},
): DelegationLink => ({
  delegationId: AgentDelegationId.make(id),
  parentThreadId: PARENT,
  childThreadId: ThreadId.make(`child-${id}`),
  status,
  key: `SCUT-${id}`,
  title: `Task ${id}`,
  role: "medium",
  providerId: ProviderId.make("claude"),
  model: "opus",
  ...overrides,
});

const resolve = (
  links: ReadonlyArray<DelegationLink>,
  status: ThreadStatus = { kind: "idle" },
  turnStatuses: ReadonlyArray<ThreadTurn["status"]> = ["completed"],
) =>
  resolveWaitingOn({
    thread: { id: PARENT, status },
    turns: turnStatuses.map((turnStatus) => ({ status: turnStatus })),
    links,
  });

const labels = (workers: ReadonlyArray<{ readonly label: string }>) =>
  workers.map((worker) => worker.label);

describe("resolveWaitingOn", () => {
  test("is null with no workers", () => {
    expect(resolve([])).toBeNull();
  });

  test("lists running workers oldest first when the turn has ended", () => {
    const waiting = resolve([link("3"), link("2"), link("1")]);
    expect(labels(waiting?.running ?? [])).toEqual(["SCUT-1", "SCUT-2", "SCUT-3"]);
    expect(waiting?.running[0]?.threadId).toBe("child-1");
    expect(waiting?.asking).toEqual([]);
  });

  test("never lists settled workers, and is null when all have settled", () => {
    const settled = [link("1", "completed"), link("2", "failed"), link("3", "canceled")];
    expect(resolve(settled)).toBeNull();
    expect(labels(resolve([...settled, link("4")])?.running ?? [])).toEqual(["SCUT-4"]);
  });

  test("separates workers blocked on a question from running ones", () => {
    const waiting = resolve([link("2", "waiting_parent"), link("1")]);
    expect(labels(waiting?.running ?? [])).toEqual(["SCUT-1"]);
    expect(labels(waiting?.asking ?? [])).toEqual(["SCUT-2"]);
  });

  test("ignores workers another thread started", () => {
    expect(resolve([link("1", "running", { parentThreadId: ThreadId.make("other") })])).toBeNull();
  });

  test("is null while a turn runs, waits on the user, or has not reached the server", () => {
    expect(
      resolve([link("1")], { kind: "running", startedAt: "2026-11-29", phase: "working" }),
    ).toBeNull();
    expect(
      resolve([link("1")], { kind: "needs-input", approvalId: ApprovalId.make("a") }),
    ).toBeNull();
    expect(resolve([link("1")], { kind: "idle" }, ["completed", "running"])).toBeNull();
  });

  test("is null before the thread has any turn", () => {
    expect(resolve([link("1")], { kind: "idle" }, [])).toBeNull();
  });

  test("shows after an interrupted or failed turn", () => {
    expect(resolve([link("1")], { kind: "idle" }, ["interrupted"])).not.toBeNull();
    expect(resolve([link("1")], { kind: "error", message: "x" }, ["failed"])).not.toBeNull();
  });

  test("lists each panel or council seat and falls back to the title without a key", () => {
    const { key: _key, ...keyless } = link("2", "running", {
      role: "council",
      title: "Review (council 2/2: opus)",
    });
    const waiting = resolve([keyless, link("1", "running", { role: "council" })]);
    expect(labels(waiting?.running ?? [])).toEqual(["SCUT-1", "Review (council 2/2: opus)"]);
  });
});

describe("listWorkers", () => {
  const workers = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ threadId: `t${i}`, label: `SCUT-${i}` }));

  test("lists up to three workers in full", () => {
    expect(listWorkers(workers(3), false)).toEqual({ listed: workers(3), hiddenCount: 0 });
  });

  test("compacts four or more, and lists every worker once expanded", () => {
    expect(listWorkers(workers(9), false)).toEqual({ listed: workers(2), hiddenCount: 7 });
    expect(listWorkers(workers(9), true)).toEqual({ listed: workers(9), hiddenCount: 0 });
  });
});

describe("describeWaitingOn", () => {
  test("names up to three workers and counts more", () => {
    expect(describeWaitingOn(resolve([link("2"), link("1")])!)).toBe(
      "Waiting on SCUT-1 and SCUT-2.",
    );
    expect(describeWaitingOn(resolve(["4", "3", "2", "1"].map((id) => link(id)))!)).toBe(
      "Waiting on 4 workers.",
    );
  });

  test("says which workers are waiting for an answer", () => {
    expect(describeWaitingOn(resolve([link("2", "waiting_parent"), link("1")])!)).toBe(
      "Waiting on SCUT-1. SCUT-2 is waiting for an answer.",
    );
  });
});
