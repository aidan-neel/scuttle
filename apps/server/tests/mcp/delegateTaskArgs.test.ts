import { describe, expect, it } from "bun:test";
import { decodeDelegateTaskArgs, wantsSeats } from "../../src/mcp/delegateTaskArgs.ts";

const base = { title: "T", brief: "B" };

describe("decodeDelegateTaskArgs", () => {
  it("accepts every stack role, including the multi-seat ones", () => {
    for (const role of ["nano", "max", "design", "panel", "council"] as const)
      expect(decodeDelegateTaskArgs({ ...base, role }).role).toBe(role);
  });

  it("lists the allowed roles when the role is unknown", () => {
    expect(() => decodeDelegateTaskArgs({ ...base, role: "huge" })).toThrow(
      'Invalid role "huge". Allowed values: medium, high, ultra, nano, small, worker, exploration, verification, fast, workhorse, coding, debugging, design, kernel, ml, large, xlarge, hard, max, escalation, agent, review, panel, council, custom:<name>.',
    );
  });

  it("accepts custom role keys and rejects malformed ones", () => {
    expect(decodeDelegateTaskArgs({ ...base, role: "custom:api-docs" }).role).toBe(
      "custom:api-docs",
    );
    expect(() => decodeDelegateTaskArgs({ ...base, role: "custom:" })).toThrow("Invalid role");
  });

  it("lists the allowed kinds when the kind is unknown", () => {
    expect(() => decodeDelegateTaskArgs({ ...base, role: "nano", kind: 4 })).toThrow(
      "Invalid kind 4. Allowed values: task, pr, review, issue.",
    );
  });

  it("takes Auto or Ask approvals but never full access", () => {
    expect(decodeDelegateTaskArgs({ ...base, runtimeMode: "approval-required" }).runtimeMode).toBe(
      "approval-required",
    );
    expect(() => decodeDelegateTaskArgs({ ...base, runtimeMode: "full-access" })).toThrow(
      'Invalid runtimeMode "full-access". Allowed values: approval-required, auto-accept-edits, auto.',
    );
  });

  it("still rejects other bad arguments", () => {
    expect(() => decodeDelegateTaskArgs({ ...base, title: "" })).toThrow();
  });
});

describe("wantsSeats", () => {
  it("fans out a panel or council unless the call names its own model", () => {
    expect(wantsSeats({ ...base, role: "panel" })).toBe(true);
    expect(wantsSeats({ ...base, role: "council", effort: "low" })).toBe(true);
    expect(wantsSeats({ ...base, role: "panel", model: "m" })).toBe(false);
    expect(wantsSeats({ ...base, role: "panel", providerId: "claude" })).toBe(false);
    expect(wantsSeats({ ...base, role: "review" })).toBe(false);
    expect(wantsSeats(base)).toBe(false);
  });
});
