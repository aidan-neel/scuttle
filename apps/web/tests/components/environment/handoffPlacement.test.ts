import { describe, expect, test } from "bun:test";
import type { EnvironmentHandoff } from "@scuttle/contracts";
import { TurnId } from "@scuttle/shared/ids";
import { placeHandoffs } from "../../../src/components/environment/handoffPlacement.ts";

const handoff = (id: string, afterTurnId: string | null, createdAt: string) =>
  ({
    id,
    threadId: "t1",
    afterTurnId,
    from: null,
    to: { id: "env-ws", name: "workstation" },
    fromCwd: "/repo",
    toCwd: "/home/ada/repo",
    summary: "# Environment handoff",
    createdAt,
  }) as unknown as EnvironmentHandoff;

const ids = (handoffs: ReadonlyArray<EnvironmentHandoff> | undefined) =>
  (handoffs ?? []).map((entry) => String(entry.id));

describe("placeHandoffs", () => {
  test("anchors each move after the turn it followed, oldest first", () => {
    const later = handoff("h2", "turn-1", "2026-12-07T02:00:00Z");
    const earlier = handoff("h1", "turn-1", "2026-12-07T01:00:00Z");
    const turns = [{ id: TurnId.make("turn-1") }, { id: TurnId.make("turn-2") }];
    const placement = placeHandoffs([later, earlier], turns);

    expect(placement.leading).toEqual([]);
    expect(ids(placement.afterTurn.get("turn-1"))).toEqual(["h1", "h2"]);
    expect(placement.afterTurn.has("turn-2")).toBe(false);
  });

  test("puts moves without a surviving turn ahead of the transcript", () => {
    const beforeAnyTurn = handoff("h1", null, "2026-12-07T01:00:00Z");
    const afterRewoundTurn = handoff("h2", "gone", "2026-12-07T02:00:00Z");
    const placement = placeHandoffs([beforeAnyTurn, afterRewoundTurn], []);

    expect(ids(placement.leading)).toEqual(["h1", "h2"]);
  });

  test("places nothing for a thread that never moved", () => {
    expect(placeHandoffs(undefined, [])).toEqual({ leading: [], afterTurn: new Map() });
  });
});
