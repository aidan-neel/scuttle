/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import { workerStatus } from "../../../src/components/agents/crewStatus.ts";
import {
  crewWho,
  groupCrewRounds,
  receiptText,
  tailRoundKey,
} from "../../../src/components/agents/crewRounds.ts";
import { makeDelegation } from "../../support/workspaceFixtures.ts";

const at = (minute: number, second = 0) =>
  `2026-12-06T10:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}.000Z`;

const turn = (id: string, minute: number) => ({ id: TurnId.make(id), startedAt: at(minute) });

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

describe("crewWho", () => {
  const bot = (name: string) => ({ name, isBot: true });
  const anonymous = { name: "SCUT-9", isBot: false };

  test("counts workers that have no identity of their own", () => {
    expect(crewWho([anonymous])).toBe("1 worker");
    expect(crewWho([anonymous, anonymous])).toBe("2 workers");
  });

  test("names teammates and counts everyone else", () => {
    expect(crewWho([bot("Moss")])).toBe("Moss");
    expect(crewWho([bot("Moss"), bot("Harbor")])).toBe("Moss and Harbor");
    expect(crewWho([bot("Moss"), anonymous, anonymous])).toBe("Moss and 2 workers");
  });

  test("counts everyone once the names stop fitting a line", () => {
    expect(crewWho(["a", "b", "c", "d"].map(bot))).toBe("4 workers");
  });
});

describe("receiptText", () => {
  test("says how long a finished round ran, from first hand-off to last finish", () => {
    const round = [worker("w1", 0, "completed", 4), worker("w2", 1, "completed", 4)];

    expect(receiptText(round, "2 workers")).toBe("2 workers finished in 3m 30s");
  });

  test("adds what went wrong to a round that partly finished", () => {
    const round = [worker("w1", 0, "completed", 4), worker("w2", 0, "failed", 4)];

    expect(receiptText(round, "2 workers")).toBe("2 workers finished in 3m 30s, 1 failed");
  });

  test("never says finished when nothing did", () => {
    expect(receiptText([worker("w1", 0, "failed", 4)], "Moss")).toBe("Moss failed after 3m 30s");
    expect(receiptText([worker("w1", 0, "canceled", 4)], "Moss")).toBe("Moss stopped after 3m 30s");
  });
});

describe("workerStatus", () => {
  test("says where a worker is in one word", () => {
    expect(workerStatus({ status: "running" }, undefined).text).toBe("Working");
    expect(workerStatus({ status: "waiting_parent" }, undefined).text).toBe("Waiting");
    expect(workerStatus({ status: "completed" }, undefined).text).toBe("Done");
    expect(workerStatus({ status: "failed" }, undefined)).toEqual({
      text: "Failed",
      tone: "danger",
    });
  });
});
