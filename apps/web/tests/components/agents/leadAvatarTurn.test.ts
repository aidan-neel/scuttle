/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { TurnId } from "@scuttle/shared/ids";
import { leadAvatarTurnId } from "../../../src/components/agents/crewModel.ts";

const turn = (id: string, assistantMessage: string) => ({ id: TurnId.make(id), assistantMessage });

describe("leadAvatarTurnId", () => {
  test("keeps the face on the last reply while a new turn lands without words", () => {
    const turns = [turn("a", "Hello"), turn("b", "")];

    expect(leadAvatarTurnId(turns, false)).toBe("a");
  });

  test("moves the face to a turn once its reply has words", () => {
    const turns = [turn("a", "Hello"), turn("b", "Done.")];

    expect(leadAvatarTurnId(turns, false)).toBe("b");
  });

  test("gives the face to no turn while the live tail speaks for the Lead", () => {
    expect(leadAvatarTurnId([turn("a", "Hello")], true)).toBeUndefined();
  });

  test("falls back to the last turn when no turn has replied yet", () => {
    expect(leadAvatarTurnId([turn("a", ""), turn("b", "  ")], false)).toBe("b");
  });
});
