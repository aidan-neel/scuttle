import { describe, expect, it } from "bun:test";
import {
  createDraftStore,
  decideDraftSave,
  decideTitleCommit,
  hasConflict,
  rebaseDraft,
  startDraft,
} from "../../../src/components/issues/issueDrafts.ts";

describe("description drafts", () => {
  it("saves an edit when nobody else changed the text", () => {
    const draft = { ...startDraft("Old text"), text: "My text" };
    expect(decideDraftSave(draft, "Old text")).toEqual({ kind: "save", text: "My text" });
  });

  it("reports a conflict when an agent changed the text while the user was writing", () => {
    const draft = { ...startDraft("Old text"), text: "My text" };
    expect(decideDraftSave(draft, "Agent text")).toEqual({
      kind: "conflict",
      theirs: "Agent text",
      mine: "My text",
    });
    expect(hasConflict(draft, "Agent text")).toBe(true);
  });

  it("does nothing when the draft already matches the current text", () => {
    const draft = { ...startDraft("Old text"), text: "Same" };
    expect(decideDraftSave(draft, "Same")).toEqual({ kind: "unchanged" });
    expect(hasConflict(draft, "Same")).toBe(false);
  });

  it("saves mine after the user chooses to keep it over the newer text", () => {
    const draft = rebaseDraft({ ...startDraft("Old text"), text: "My text" }, "Agent text");
    expect(decideDraftSave(draft, "Agent text")).toEqual({ kind: "save", text: "My text" });
  });
});

describe("createDraftStore", () => {
  it("keeps each issue's draft when the user switches issues", () => {
    const store = createDraftStore();
    store.set("issue-a", { base: "", text: "draft for A" });
    store.set("issue-b", { base: "", text: "draft for B" });
    expect(store.get("issue-a")?.text).toBe("draft for A");
    expect(store.get("issue-b")?.text).toBe("draft for B");
  });

  it("drops the oldest draft past the limit", () => {
    const store = createDraftStore(2);
    store.set("a", { base: "", text: "a" });
    store.set("b", { base: "", text: "b" });
    store.set("c", { base: "", text: "c" });
    expect(store.get("a")).toBeUndefined();
    expect(store.get("c")?.text).toBe("c");
  });

  it("forgets a draft after it is saved", () => {
    const store = createDraftStore();
    store.set("a", { base: "", text: "a" });
    store.delete("a");
    expect(store.get("a")).toBeUndefined();
  });
});

describe("decideTitleCommit", () => {
  it("commits the trimmed title when the user changed it", () => {
    expect(decideTitleCommit("  New title ", "Old title", "Agent renamed it")).toBe("New title");
  });

  it("skips an empty or unchanged title", () => {
    expect(decideTitleCommit("   ", "Title", "Title")).toBeNull();
    expect(decideTitleCommit("Agent renamed it", "Old title", "Agent renamed it")).toBeNull();
  });

  it("keeps an agent's rename when the user leaves the editor without typing", () => {
    expect(decideTitleCommit("Old title", "Old title", "Agent renamed it")).toBeNull();
  });
});
