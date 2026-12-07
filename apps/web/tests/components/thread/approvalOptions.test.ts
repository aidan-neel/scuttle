import { describe, expect, it } from "bun:test";
import type { ApprovalOption } from "@scuttle/contracts";
import {
  type ApprovalKeyPress,
  approvalActions,
  approvalKeyChoice,
} from "../../../src/components/thread/approvalOptions.ts";

const CODEX: ReadonlyArray<ApprovalOption> = [
  { id: "accept", label: "Approve once" },
  { id: "acceptForSession", label: "Approve for session" },
  { id: "decline", label: "Decline" },
];

const press = (key: string, overrides: Partial<ApprovalKeyPress> = {}): ApprovalKeyPress => ({
  key,
  onControl: false,
  modified: false,
  composing: false,
  repeat: false,
  justFocused: false,
  ...overrides,
});

const roles = (options: ReadonlyArray<ApprovalOption>) =>
  approvalActions(options).map(({ option, role, key }) => [option.id, role, key]);

describe("approvalActions", () => {
  it("keeps Codex's order and puts Enter on the one-time approval, Escape on Decline", () => {
    expect(roles(CODEX)).toEqual([
      ["accept", "approve", "Enter"],
      ["acceptForSession", "broader", null],
      ["decline", "deny", "Escape"],
    ]);
  });

  it("never lets Enter grant a permanent rule when the provider lists it first", () => {
    const options = [
      { id: "allow_always", label: "Always allow" },
      { id: "allow_once", label: "Allow once" },
      { id: "reject_once", label: "Reject" },
      { id: "reject_always", label: "Always reject" },
    ];

    expect(roles(options)).toEqual([
      ["allow_once", "approve", "Enter"],
      ["allow_always", "broader", null],
      ["reject_once", "deny", "Escape"],
      ["reject_always", "deny", null],
    ]);
  });

  it("treats Claude's Deny and an ACP Reject as refusals", () => {
    expect(
      roles([
        { id: "allow", label: "Allow" },
        { id: "deny", label: "Deny" },
      ]),
    ).toEqual([
      ["allow", "approve", "Enter"],
      ["deny", "deny", "Escape"],
    ]);
    expect(
      roles([
        { id: "allow", label: "Allow once" },
        { id: "x", label: "Reject" },
      ]),
    ).toEqual([
      ["allow", "approve", "Enter"],
      ["x", "deny", "Escape"],
    ]);
  });

  it("gives Enter nothing when every approval is broad", () => {
    expect(roles([{ id: "session", label: "Allow for session" }])).toEqual([
      ["session", "approve", null],
    ]);
  });

  it("treats a No or Don't allow option as a refusal", () => {
    expect(
      roles([
        { id: "a", label: "No" },
        { id: "b", label: "Don't allow" },
        { id: "c", label: "Yes" },
      ]),
    ).toEqual([
      ["c", "approve", "Enter"],
      ["a", "deny", "Escape"],
      ["b", "deny", null],
    ]);
  });
});

describe("approvalKeyChoice", () => {
  const actions = approvalActions(CODEX);

  it("answers Enter with the one-time approval and Escape with the refusal", () => {
    expect(approvalKeyChoice(actions, press("Enter"))).toBe("accept");
    expect(approvalKeyChoice(actions, press("Escape"))).toBe("decline");
  });

  it("leaves Enter to a focused button, which answers with its own option", () => {
    expect(approvalKeyChoice(actions, press("Enter", { onControl: true }))).toBeNull();
    expect(approvalKeyChoice(actions, press("Escape", { onControl: true }))).toBe("decline");
  });

  it("ignores chords, IME composition, held keys, and other keys", () => {
    expect(approvalKeyChoice(actions, press("Enter", { modified: true }))).toBeNull();
    expect(approvalKeyChoice(actions, press("Enter", { composing: true }))).toBeNull();
    expect(approvalKeyChoice(actions, press("Escape", { repeat: true }))).toBeNull();
    expect(approvalKeyChoice(actions, press("a"))).toBeNull();
  });

  it("ignores Enter right after focus arrives, so a double-tap can't approve the next card", () => {
    expect(approvalKeyChoice(actions, press("Enter", { justFocused: true }))).toBeNull();
    expect(approvalKeyChoice(actions, press("Escape", { justFocused: true }))).toBe("decline");
  });

  it("does nothing on Escape when the provider offers no refusal", () => {
    const only = approvalActions([{ id: "continue", label: "Continue" }]);

    expect(approvalKeyChoice(only, press("Escape"))).toBeNull();
  });
});
