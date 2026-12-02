import { describe, expect, it } from "bun:test";
import type { AgentIssue } from "@scuttle/contracts";
import { AgentId, AgentIssueId } from "@scuttle/shared/ids";
import {
  buildCommentBody,
  columnPosition,
  commentNotifyTarget,
  issueSearchParam,
  resolveIssueSelection,
  revealColumn,
  rowScrollTarget,
  stepDirection,
} from "../../../src/components/issues/issueSheetModel.ts";

const HARBOR = AgentId.make("agent-harbor");
const QUILL = AgentId.make("agent-quill");

const makeIssue = (id: string, key: string, agentId = HARBOR): AgentIssue => ({
  id: AgentIssueId.make(id),
  agentId,
  key,
  title: `Issue ${key}`,
  description: "",
  state: "todo",
  priority: "normal",
  assignee: { kind: "unassigned" },
  createdBy: "user",
  labels: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const quillDup = makeIssue("id-quill-dup", "DUP-1", QUILL);
const harborDup = makeIssue("id-harbor-dup", "DUP-1", HARBOR);
const solo = makeIssue("id-solo", "HRB-2");
const issues = [quillDup, harborDup, solo];

const KEY = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

describe("resolveIssueSelection", () => {
  it("selects by id when two agents share a key", () => {
    expect(resolveIssueSelection(issues, "id-harbor-dup", false)).toEqual({
      kind: "found",
      issue: harborDup,
    });
  });

  it("selects by key when the key is unique", () => {
    expect(resolveIssueSelection(issues, "HRB-2", false)).toEqual({ kind: "found", issue: solo });
  });

  it("reports a missing issue once the workspace has loaded", () => {
    expect(resolveIssueSelection(issues, "NOPE-99", false)).toEqual({
      kind: "missing",
      param: "NOPE-99",
    });
  });

  it("waits instead of reporting missing while the workspace loads", () => {
    expect(resolveIssueSelection([], "NOPE-99", true)).toEqual({ kind: "loading" });
  });

  it("selects nothing without a param", () => {
    expect(resolveIssueSelection(issues, undefined, false)).toEqual({ kind: "none" });
  });
});

describe("issueSearchParam", () => {
  it("uses the id when another agent's issue shares the key", () => {
    expect(issueSearchParam(harborDup, issues)).toBe("id-harbor-dup");
  });

  it("uses the readable key when it is unique", () => {
    expect(issueSearchParam(solo, issues)).toBe("HRB-2");
  });
});

describe("columnPosition", () => {
  const column = [quillDup, harborDup, solo];

  it("reports the index, total and neighbours in the column", () => {
    expect(columnPosition(harborDup, column)).toEqual({
      index: 1,
      total: 3,
      previous: quillDup,
      next: solo,
    });
  });

  it("has no previous at the top and no next at the bottom", () => {
    expect(columnPosition(quillDup, column)?.previous).toBeNull();
    expect(columnPosition(solo, column)?.next).toBeNull();
  });

  it("returns null when filters hide the issue", () => {
    expect(columnPosition(solo, [quillDup])).toBeNull();
  });
});

describe("rowScrollTarget", () => {
  const rowHeights = [90, 122, 90, 90];

  it("leaves the scroll alone when the row is visible", () => {
    expect(
      rowScrollTarget({ rowHeights, gap: 8, index: 1, scrollTop: 0, viewportHeight: 400 }),
    ).toBeNull();
  });

  it("scrolls down so a row below the viewport ends at its bottom edge", () => {
    expect(
      rowScrollTarget({ rowHeights, gap: 8, index: 3, scrollTop: 0, viewportHeight: 200 }),
    ).toBe(416 - 200);
  });

  it("scrolls up to a row above the viewport", () => {
    expect(
      rowScrollTarget({ rowHeights, gap: 8, index: 1, scrollTop: 300, viewportHeight: 200 }),
    ).toBe(98);
  });
});

describe("stepDirection", () => {
  it("maps plain arrows to previous and next", () => {
    expect(stepDirection({ ...KEY, key: "ArrowUp" })).toBe("previous");
    expect(stepDirection({ ...KEY, key: "ArrowDown" })).toBe("next");
  });

  it("ignores arrows with modifiers and other keys", () => {
    expect(stepDirection({ ...KEY, key: "ArrowDown", shiftKey: true })).toBeNull();
    expect(stepDirection({ ...KEY, key: "j" })).toBeNull();
  });
});

describe("commentNotifyTarget", () => {
  it("notifies the assigned agent", () => {
    const issue = { ...solo, assignee: { kind: "agent" as const, agentId: QUILL } };
    expect(commentNotifyTarget(issue)).toBe(QUILL);
  });

  it("notifies the owner when the issue needs the user or an agent filed it", () => {
    expect(commentNotifyTarget({ ...solo, state: "needs_you" })).toBe(HARBOR);
    expect(commentNotifyTarget({ ...solo, createdBy: "agent" })).toBe(HARBOR);
  });

  it("notifies nobody on an unassigned issue the user filed", () => {
    expect(commentNotifyTarget(solo)).toBeNull();
  });
});

describe("buildCommentBody", () => {
  const image = { id: "0b7c2c1e-6f1d-4c55-9a43-1c2d3e4f5a6b", name: "shot [1].png" };

  it("appends uploaded images as attachment links", () => {
    expect(buildCommentBody("Looks wrong here", [image])).toBe(
      "Looks wrong here\n\n![shot \\[1\\].png](/api/attachments/0b7c2c1e-6f1d-4c55-9a43-1c2d3e4f5a6b)",
    );
  });

  it("sends an image with no text", () => {
    expect(buildCommentBody("", [image])).toBe(
      "![shot \\[1\\].png](/api/attachments/0b7c2c1e-6f1d-4c55-9a43-1c2d3e4f5a6b)",
    );
  });

  it("inlines a pasted snippet where its marker sits", () => {
    const snippet = { name: "Pasted · 2 lines", content: "a\nb" };
    expect(buildCommentBody("See [Snippet: Pasted · 2 lines] above", [snippet])).toBe(
      "See \n```\na\nb\n```\n above",
    );
  });
});

describe("revealColumn", () => {
  const board = { left: 300, right: 1440 };
  const sheet = { left: 860, right: 1432 };

  it("scrolls a column hidden under the docked sheet to its left", () => {
    expect(revealColumn({ left: 1000, right: 1304 }, board, sheet)).toBe(1304 - 852);
  });

  it("never scrolls the column past the board's left edge", () => {
    expect(revealColumn({ left: 600, right: 1400 }, board, sheet)).toBe(300);
  });

  it("scrolls back to a column cut off on the left", () => {
    expect(revealColumn({ left: 200, right: 504 }, board, sheet)).toBe(-100);
  });

  it("leaves a visible column alone and ignores a full-width sheet", () => {
    expect(revealColumn({ left: 320, right: 624 }, board, sheet)).toBe(0);
    expect(revealColumn({ left: 1000, right: 1304 }, board, { left: 300, right: 1440 })).toBe(0);
  });
});
