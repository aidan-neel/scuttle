import { describe, expect, it } from "bun:test";
import {
  type IssueDetails,
  summarizeIssueDetailChanges,
} from "../../src/services/agent/issueChangeSummary.ts";

const base: IssueDetails = {
  title: "Old",
  description: "Body",
  labels: ["storage"],
};

const keyOf = (id: string) => (id === "rel-1" ? "HRB-4" : undefined);

const summarize = (patch: Partial<IssueDetails>) =>
  summarizeIssueDetailChanges(base, { ...base, ...patch }, keyOf);

describe("summarizeIssueDetailChanges", () => {
  it("returns nothing when no detail changed", () => {
    expect(summarize({})).toEqual([]);
  });

  it("names a rename with both titles", () => {
    expect(summarize({ title: "New" })).toEqual(['Renamed from "Old" to "New".']);
  });

  it("notes a description edit without quoting it", () => {
    expect(summarize({ description: "Other" })).toEqual(["Edited the description."]);
  });

  it("sets and clears the due date", () => {
    expect(summarize({ dueDate: "2026-12-11" })).toEqual(["Set the due date to 2026-12-11."]);
    const withDue = { ...base, dueDate: "2026-12-11" };
    expect(summarizeIssueDetailChanges(withDue, base, keyOf)).toEqual(["Cleared the due date."]);
  });

  it("links a related issue by key, falls back when the key is unknown, and clears it", () => {
    expect(summarize({ relatedIssueId: "rel-1" })).toEqual(["Linked HRB-4."]);
    expect(summarize({ relatedIssueId: "gone" })).toEqual(["Linked a related issue."]);
    const linked = { ...base, relatedIssueId: "rel-1" };
    expect(summarizeIssueDetailChanges(linked, base, keyOf)).toEqual([
      "Cleared the related issue.",
    ]);
  });

  it("names added and removed labels and ignores a reordered or repeated set", () => {
    expect(summarize({ labels: ["storage", "uploads"] })).toEqual(["Added label uploads."]);
    expect(summarize({ labels: [] })).toEqual(["Removed label storage."]);
    expect(summarize({ labels: ["a", "b"] })).toEqual([
      "Added labels a, b.",
      "Removed label storage.",
    ]);
    const two = { ...base, labels: ["a", "b"] };
    expect(summarizeIssueDetailChanges(two, { ...two, labels: ["b", "a", "a"] }, keyOf)).toEqual(
      [],
    );
  });

  it("names external URL and PR number changes", () => {
    expect(summarize({ externalUrl: "https://x.test/1" })).toEqual([
      "Set the external URL to https://x.test/1.",
    ]);
    expect(summarize({ prNumber: 42 })).toEqual(["Linked PR #42."]);
    const withPr = { ...base, prNumber: 42, externalUrl: "https://x.test/1" };
    expect(summarizeIssueDetailChanges(withPr, base, keyOf)).toEqual([
      "Cleared the external URL.",
      "Cleared the PR link.",
    ]);
  });

  it("lists several changes in field order", () => {
    expect(summarize({ title: "New", description: "Other", dueDate: "2026-12-11" })).toEqual([
      'Renamed from "Old" to "New".',
      "Edited the description.",
      "Set the due date to 2026-12-11.",
    ]);
  });
});
