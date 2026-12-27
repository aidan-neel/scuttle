/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { workerStatus } from "../../../src/components/agents/crewStatus.ts";
import { crewWho } from "../../../src/components/agents/crewWords.ts";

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
