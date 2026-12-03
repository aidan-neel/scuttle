import { describe, expect, it } from "bun:test";
import { unknownIssueMessage } from "../../src/mcp/issueRefs.ts";

const workers = [{ key: "SCUT-3", title: "Audit cards" }, { title: "No key" }];

describe("unknownIssueMessage", () => {
  it("says a worker key names a thread when it is passed as an issue", () => {
    expect(unknownIssueMessage(" scut-3 ", workers)).toBe(
      '"scut-3" is the key of the worker "Audit cards", a thread, not an issue. Pass an issue key or id from scuttle_issue_list.',
    );
  });

  it("names the issue a worker is linked to", () => {
    const linked = [{ key: "STRS-2", title: "Read README", issueId: "issue-1" }];
    expect(unknownIssueMessage("STRS-2", linked, [{ id: "issue-1", key: "STRS-1" }])).toContain(
      "That worker is linked to issue STRS-1; pass STRS-1 to target the issue.",
    );
  });

  it("points at the issue list for any other unknown reference", () => {
    expect(unknownIssueMessage("NOPE-1", workers)).toContain("scuttle_issue_list");
    expect(unknownIssueMessage("NOPE-1", workers)).not.toContain("worker");
  });
});
