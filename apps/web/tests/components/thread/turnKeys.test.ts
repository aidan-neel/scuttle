/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { TurnId } from "@scuttle/shared/ids";
import { trackTurnKeys } from "../../../src/components/thread/ThreadTurnList.tsx";

const turn = (id: string, userMessage: string = id) => ({ id: TurnId.make(id), userMessage });

describe("trackTurnKeys", () => {
  test("nothing animates in on the first render", () => {
    const keyed = trackTurnKeys(null, "t1", [turn("a"), turn("b")]);

    expect([...keyed.entering]).toEqual([]);
    expect(keyed.keys.get("b")).toBe("b");
  });

  test("a turn appended after the last known turn animates in", () => {
    const first = trackTurnKeys(null, "t1", [turn("a")]);
    const next = trackTurnKeys(first, "t1", [turn("a"), turn("b")]);

    expect([...next.entering]).toEqual(["b"]);
  });

  test("the server turn keeps the key of the optimistic copy it replaces", () => {
    const first = trackTurnKeys(null, "t1", [turn("a")]);
    const sent = trackTurnKeys(first, "t1", [turn("a"), turn("optimistic:1-1", "Ship it")]);
    const landed = trackTurnKeys(sent, "t1", [turn("a"), turn("server-1", "Ship it")]);

    expect(landed.keys.get("server-1")).toBe("optimistic:1-1");
    expect([...landed.entering]).toEqual([]);
    const later = trackTurnKeys(landed, "t1", [turn("a"), turn("server-1", "Ship it")]);
    expect(later.keys.get("server-1")).toBe("optimistic:1-1");
  });

  test("a different message does not take over an optimistic key", () => {
    const sent = trackTurnKeys(trackTurnKeys(null, "t1", [turn("a")]), "t1", [
      turn("a"),
      turn("optimistic:1-1", "Ship it"),
    ]);
    const other = trackTurnKeys(sent, "t1", [turn("a"), turn("server-2", "Something else")]);

    expect(other.keys.get("server-2")).toBe("server-2");
    expect([...other.entering]).toEqual(["server-2"]);
  });

  test("turns that appear before the known ones load as history without animating", () => {
    const first = trackTurnKeys(null, "t1", [turn("c")]);
    const next = trackTurnKeys(first, "t1", [turn("a"), turn("b"), turn("c")]);

    expect([...next.entering]).toEqual([]);
  });

  test("switching threads resets keys and animates nothing", () => {
    const first = trackTurnKeys(null, "t1", [turn("a")]);
    const other = trackTurnKeys(first, "t2", [turn("x"), turn("y")]);

    expect([...other.entering]).toEqual([]);
    expect(other.keys.get("x")).toBe("x");
  });
});
