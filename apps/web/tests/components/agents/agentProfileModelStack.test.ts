/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { modelStackSummary } from "../../../src/components/agents/AgentProfileDialog.tsx";

describe("modelStackSummary", () => {
  test("shows a bare inactive Off when the stack is off and the bot has no overrides", () => {
    expect(modelStackSummary(false, 0, "scuttle")).toEqual({ inactive: true, label: "Off" });
  });

  test("shows saved overrides as inactive when the stack is off", () => {
    expect(modelStackSummary(false, 7, "scuttle")).toEqual({
      inactive: true,
      label: "Off (7 saved overrides)",
    });
    expect(modelStackSummary(false, 1, "scuttle")).toEqual({
      inactive: true,
      label: "Off (1 saved override)",
    });
  });

  test("shows the active override count when the stack is on", () => {
    expect(modelStackSummary(true, 7, "scuttle")).toEqual({
      inactive: false,
      label: "7 overrides",
    });
    expect(modelStackSummary(true, 1, "scuttle")).toEqual({ inactive: false, label: "1 override" });
  });

  test("shows project inheritance when the stack is on and the bot has no overrides", () => {
    expect(modelStackSummary(true, 0, "scuttle")).toEqual({
      inactive: false,
      label: "Inherits scuttle",
    });
  });
});
