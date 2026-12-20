/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { DelegationLink, ThreadTurn } from "@scuttle/contracts";
import { AgentDelegationId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { describeWaitingOn, resolveWaitingOn } from "../../../src/components/thread/waitingOn.ts";

const PARENT = ThreadId.make("captain");

const link = (
  id: string,
  status: DelegationLink["status"] = "running",
  overrides: Partial<DelegationLink> = {},
): DelegationLink => ({
  starting: false,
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
  turns: ReadonlyArray<Pick<ThreadTurn, "status" | "origin">> = [{ status: "completed" }],
) => resolveWaitingOn({ thread: { id: PARENT }, turns, links });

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

  test("is null while a visible turn runs, even beside a hidden one", () => {
    expect(resolve([link("1")], [{ status: "completed" }, { status: "running" }])).toBeNull();
    expect(
      resolve(
        [link("1")],
        [
          { status: "running", origin: "bounce" },
          { status: "running", origin: "system" },
        ],
      ),
    ).toBeNull();
  });

  test("stays up while only a hidden turn runs", () => {
    const waiting = resolve(
      [link("1", "waiting_parent")],
      [{ status: "running", origin: "bounce" }],
    );
    expect(labels(waiting?.asking ?? [])).toEqual(["SCUT-1"]);
  });

  test("is null before the thread has any turn", () => {
    expect(resolve([link("1")], [])).toBeNull();
  });

  test("shows after an interrupted or failed turn", () => {
    expect(resolve([link("1")], [{ status: "interrupted" }])).not.toBeNull();
    expect(resolve([link("1")], [{ status: "failed" }])).not.toBeNull();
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
