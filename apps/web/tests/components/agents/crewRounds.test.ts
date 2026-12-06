/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { AgentDelegation, ThreadLive } from "@scuttle/contracts";
import { ActivityId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { workerPhrase } from "../../../src/components/agents/CrewRowWorkers.tsx";
import {
  crewVerb,
  groupCrewRounds,
  leadSpotFor,
  tailRoundKey,
  namedWorkers,
  receiptText,
  roundSpan,
} from "../../../src/components/agents/crewRounds.ts";
import { makeDelegation } from "../../support/workspaceFixtures.ts";

const at = (minute: number, second = 0) =>
  `2026-12-06T10:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}.000Z`;

const turn = (id: string, minute: number, status: "running" | "completed" = "completed") => ({
  id: TurnId.make(id),
  startedAt: at(minute),
  assistantMessage: id === "silent" ? "" : `Reply ${id}`,
  status,
  activities: [],
});

const worker = (
  id: string,
  createdMinute: number,
  status: AgentDelegation["status"] = "running",
  completedMinute?: number,
) =>
  makeDelegation(id, {
    childThreadId: ThreadId.make(`child-${id}`),
    status,
    createdAt: at(createdMinute, 30),
    ...(completedMinute === undefined ? {} : { completedAt: at(completedMinute) }),
  });

const ids = (map: ReadonlyMap<string, ReadonlyArray<AgentDelegation>>) =>
  [...map].map(([turnId, round]) => [turnId, round.map((delegation) => String(delegation.id))]);

describe("groupCrewRounds", () => {
  test("puts a finished round right after the turn that handed it off", () => {
    const turns = [turn("a", 0), turn("b", 10)];
    const crew = [worker("w1", 0, "completed", 4), worker("w2", 0, "completed", 5)];

    expect(ids(groupCrewRounds(turns, crew))).toEqual([["a", ["w1", "w2"]]]);
  });

  test("joins a round still running when the next one starts, so only one row is live", () => {
    const turns = [turn("a", 0), turn("b", 2)];
    const crew = [worker("w1", 0), worker("w2", 2), worker("w3", 2)];

    expect(ids(groupCrewRounds(turns, crew))).toEqual([["b", ["w1", "w2", "w3"]]]);
  });

  test("keeps rounds that never overlapped apart", () => {
    const turns = [turn("a", 0), turn("b", 5)];
    const crew = [worker("w1", 0, "completed", 3), worker("w2", 5)];

    expect(ids(groupCrewRounds(turns, crew))).toEqual([
      ["a", ["w1"]],
      ["b", ["w2"]],
    ]);
  });

  test("moves a live round under a prompt sent while it runs", () => {
    const turns = [turn("a", 0), turn("b", 3)];

    expect(ids(groupCrewRounds(turns, [worker("w1", 0)]))).toEqual([["b", ["w1"]]]);
  });

  test("leaves a settled round in place when the Lead's wake-up turn lands after it", () => {
    const turns = [turn("a", 0), turn("wake", 6)];
    const crew = [worker("w1", 0, "completed", 5)];

    expect(ids(groupCrewRounds(turns, crew))).toEqual([["a", ["w1"]]]);
  });
});

describe("tailRoundKey", () => {
  test("names the newest round while any of its workers runs, so it stays in the tail", () => {
    const turns = [turn("a", 0), turn("b", 5)];
    const rounds = groupCrewRounds(turns, [worker("w1", 0, "completed", 3), worker("w2", 5)]);

    expect(tailRoundKey(rounds, "b")).toBe("b");
  });

  test("keeps a round that just settled in the tail while its turn is still the last", () => {
    const rounds = groupCrewRounds([turn("a", 0)], [worker("w1", 0, "completed", 3)]);

    expect(tailRoundKey(rounds, "a")).toBe("a");
  });

  test("hands a settled round to its turn once a newer turn lands below it", () => {
    const turns = [turn("a", 0), turn("wake", 6)];
    const rounds = groupCrewRounds(turns, [worker("w1", 0, "completed", 5)]);

    expect(tailRoundKey(rounds, "wake")).toBeUndefined();
  });
});

describe("leadSpotFor", () => {
  test("puts the face beside Working for while the newest turn has no words yet", () => {
    const turns = [turn("a", 0), turn("silent", 1, "running")];

    expect(leadSpotFor(turns)).toEqual({ kind: "work", turnId: "silent" });
  });

  test("moves the face to the reply once the running turn has words", () => {
    expect(leadSpotFor([turn("a", 0), turn("b", 1, "running")])).toEqual({
      kind: "reply",
      turnId: "b",
    });
  });

  test("keeps the face on the last reply when a settled turn has no words", () => {
    expect(leadSpotFor([turn("a", 0), turn("silent", 1)])).toEqual({
      kind: "reply",
      turnId: "a",
    });
  });

  test("shows no face on a settled Worked for row before the Lead has said anything", () => {
    expect(leadSpotFor([turn("silent", 0)])).toEqual({ kind: "none" });
  });

  test("has no spot before the first turn", () => {
    expect(leadSpotFor([])).toEqual({ kind: "none" });
  });
});

describe("crew row words", () => {
  test("names up to three workers and counts four or more", () => {
    expect(namedWorkers(["a", "b", "c"])).toEqual(["a", "b", "c"]);
    expect(namedWorkers(["a", "b", "c", "d"])).toBeNull();
  });

  test("answers when every running worker waits on the Lead, else waits on them", () => {
    expect(crewVerb([{ status: "waiting_parent" }])).toBe("Answering");
    expect(crewVerb([{ status: "waiting_parent" }, { status: "running" }])).toBe("Waiting on");
  });

  test("writes the finished receipt with names, a count, or what did not finish", () => {
    const done = { status: "completed" } as const;
    expect(receiptText([done, done, done], ["SCUT-9", "SCUT-10", "SCUT-11"])).toBe(
      "SCUT-9, SCUT-10 & SCUT-11 finished",
    );
    expect(receiptText([done, done, done, done], ["a", "b", "c", "d"])).toBe("4 workers finished");
    expect(receiptText([done, { status: "failed" }], ["a", "b"])).toBe("a & b finished · 1 failed");
    expect(receiptText([{ status: "canceled" }], ["a"])).toBe("a stopped");
  });

  test("freezes the clock at the span from the first hand-off to the last finish", () => {
    const crew = [worker("w1", 0, "completed", 4), worker("w2", 1, "completed", 4)];

    expect(roundSpan(crew)).toBe("3m 30s");
    expect(roundSpan([worker("w3", 0)])).toBeNull();
  });
});

describe("workerPhrase", () => {
  const tool: ThreadLive = {
    threadId: ThreadId.make("child"),
    turnStartedAt: at(0),
    roundStartedAt: at(0),
    activity: {
      kind: "tool",
      since: at(0),
      activityId: ActivityId.make("act-1"),
      activityKind: "file",
      phrase: "Reading src/app.ts",
    },
  };

  test("says what a running worker is doing, with no clock", () => {
    expect(workerPhrase({ status: "running" }, tool, false)).toEqual({
      text: "Reading src/app.ts",
      tone: "faint",
    });
  });

  test("puts a worker that needs the user's OK in the input colour", () => {
    expect(workerPhrase({ status: "running" }, tool, true).tone).toBe("input");
  });

  test("says Done, Failed or Stopped once a worker settles", () => {
    expect(workerPhrase({ status: "completed" }, undefined, false).text).toBe("Done");
    expect(workerPhrase({ status: "failed" }, undefined, false)).toEqual({
      text: "Failed",
      tone: "danger",
    });
    expect(workerPhrase({ status: "canceled" }, undefined, false).text).toBe("Stopped");
  });
});
