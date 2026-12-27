import { describe, expect, it } from "bun:test";
import type { Agent, Project } from "@scuttle/contracts";
import { AgentDelegationId, AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { buildThreadDelegationBrief } from "../../src/services/agent/agentBounceDispatcher.ts";
import { buildDelegationBrief } from "../../src/services/agent/agentPrompts.ts";

const NOW = "2026-12-22T00:00:00.000Z";

const project: Project = {
  id: ProjectId.make("p1"),
  name: "Repo",
  path: "/repo",
  isGitRepo: true,
  isScratch: false,
  defaultBranch: "main",
  createdAt: NOW,
  updatedAt: NOW,
};

const agent: Agent = {
  id: AgentId.make("agent-1"),
  kind: "lead",
  projectId: project.id,
  projectName: project.name,
  projectPath: project.path,
  name: "Demo",
  purpose: "",
  primaryThreadId: ThreadId.make("thread-1"),
  runtime: "local",
  modelSelection: {
    providerId: ProviderId.make("codex"),
    providerKind: "codex",
    model: "any-model",
  },
  modelStack: {},
  instructionsMd: "",
  pinned: false,
  needsAttention: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const task = {
  delegationId: AgentDelegationId.make("d1"),
  maxBounces: 0,
  kind: "pr",
  title: "Fix",
  brief: "Fix the bug.",
} as const;

describe.each([
  ["agent-backed", buildDelegationBrief({ ...task, agent, pinnedMemories: [] })],
  ["thread-backed", buildThreadDelegationBrief({ ...task, project })],
])("%s worker brief", (_backing, brief) => {
  it("asks for the narrowest tests plus type checking and linting of the change", () => {
    expect(brief).toContain(
      "Run the narrowest tests that cover your change, plus the project's type checker and linter on what you changed.",
    );
  });

  it("asks for failure-only test output and searching long logs", () => {
    expect(brief).toContain(
      "Use the test runner's failure-only or quiet output if it has one, and search long logs for failures instead of printing them.",
    );
  });

  it("limits the full suite to one run and leaves it to pull request CI", () => {
    expect(brief).toContain(
      "Run the full suite at most once, and leave it to CI if CI runs it on the pull request.",
    );
  });

  it("asks for one long wait instead of repeated checks on a slow command", () => {
    expect(brief).toContain(
      "When a command is slow, wait with the longest blocking call your command tool allows instead of checking on it repeatedly.",
    );
  });

  it("points the pull request workflow at the same verification guidance", () => {
    expect(brief).toContain('verify them as described in "Before You Reply"');
  });
});

it("limits both review kinds and review roles to one read-only pass on either parent type", () => {
  const shared = { ...task, isWorktree: true, sharedBranch: "feature" };
  for (const review of [
    { ...shared, kind: "review" },
    { ...shared, role: "review" },
  ] as const) {
    for (const brief of [
      buildDelegationBrief({ ...review, agent, pinnedMemories: [] }),
      buildThreadDelegationBrief({ ...review, project }),
    ]) {
      expect(brief).toContain("one read-only pass over the diff and directly touched code");
      expect(brief).toContain("concrete bugs, regressions, spec gaps or security issues");
      expect(brief).toContain("Do not write scratch fuzzers, oracles or new test harnesses");
      expect(brief).toContain("## Shared Worktree");
      expect(brief).not.toContain("Push to this branch");
      expect(brief).not.toContain("Before You Reply");
      expect(brief).not.toContain("E2E PR Workflow");
    }
  }
});
