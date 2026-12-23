import { describe, expect, test } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import {
  clearComposerHandoff,
  isNewThreadArrival,
  markNewThreadArrival,
} from "../../../src/components/thread/composerHandoff.ts";
import {
  buildPendingThreadDetail,
  clearPendingThread,
  failPendingThread,
  getPendingThread,
  pendingTitleFromPrompt,
  startPendingThread,
} from "../../../src/components/thread/pendingThread.ts";

describe("pendingThread", () => {
  test("derives a concise title from the first non-empty line", () => {
    expect(pendingTitleFromPrompt("  \n  Fix the login bug\nmore details")).toBe(
      "Fix the login bug",
    );
    expect(pendingTitleFromPrompt("   ")).toBe("New thread");
    const long = "a".repeat(80);
    expect(pendingTitleFromPrompt(long).length).toBeLessThanOrEqual(64);
    expect(pendingTitleFromPrompt(long).endsWith("…")).toBe(true);
  });

  test("registers, fails, and clears an optimistic pending thread", () => {
    const detail = buildPendingThreadDetail({
      prompt: "Investigate test flake",
      modelSelection: {
        providerId: ProviderId.make("claude"),
        providerKind: "claude",
        model: "claude-opus-4-6",
      },
      project: null,
      runtime: "local",
      branch: "main",
      runtimeMode: "full-access",
      interactionMode: "default",
    });
    const id = startPendingThread(detail);
    expect(getPendingThread(id)?.detail.thread.title).toBe("Investigate test flake");
    expect(getPendingThread(id)?.detail.turns).toHaveLength(1);
    expect(getPendingThread(id)?.error).toBeNull();

    failPendingThread(id, "Worktree failed");
    expect(getPendingThread(id)?.error).toBe("Worktree failed");

    clearPendingThread(id);
    expect(getPendingThread(id)).toBeNull();
  });

  test("markNewThreadArrival preserves no-skeleton arrival across ID swap", () => {
    clearComposerHandoff();
    markNewThreadArrival("real-thread-42");
    expect(isNewThreadArrival("real-thread-42")).toBe(true);
    clearComposerHandoff();
  });
});
