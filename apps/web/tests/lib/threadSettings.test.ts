import { describe, expect, test } from "bun:test";
import type { Thread } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { effectiveThreadSettings } from "@/lib/threadSettings.ts";

const SONNET = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-5-5",
};
const OPUS = { ...SONNET, model: "claude-opus-5-5" };

const thread: Thread = {
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("proj-1"),
  projectName: "scuttle",
  title: "Thread",
  runtime: "local",
  branch: "main",
  cwd: "/workspace/scuttle",
  modelSelection: SONNET,
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "running", startedAt: "2026-11-29T00:00:00.000Z", phase: "working" },
  createdAt: "2026-11-29T00:00:00.000Z",
  updatedAt: "2026-11-29T00:00:00.000Z",
};

describe("effectiveThreadSettings", () => {
  test("uses the live settings and shows no note when nothing is pending", () => {
    expect(effectiveThreadSettings(thread)).toEqual({
      modelSelection: SONNET,
      runtime: "local",
      interactionMode: "default",
      pendingNote: null,
    });
  });

  test("shows pending settings and names each one that waits for the next turn", () => {
    expect(
      effectiveThreadSettings({
        ...thread,
        pendingSettings: { modelSelection: OPUS, runtime: "worktree" },
      }),
    ).toEqual({
      modelSelection: OPUS,
      runtime: "worktree",
      interactionMode: "default",
      pendingNote: "Model, Runtime changes apply on the next turn.",
    });
    expect(
      effectiveThreadSettings({ ...thread, pendingSettings: { interactionMode: "plan" } })
        .pendingNote,
    ).toBe("Mode change applies on the next turn.");
  });
});
