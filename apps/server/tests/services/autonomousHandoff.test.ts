import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import {
  AgentId,
  AgentIssueId,
  AgentMemoryId,
  ProjectId,
  ProviderId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { insertIssue } from "../../src/services/agent/agentIssueStore.ts";
import { insertMemory } from "../../src/services/agent/agentMemoryStore.ts";
import { insertAgent } from "../../src/services/agent/agentStore.ts";
import { insertThreadRow } from "../../src/services/threadStore.ts";
import { parseHandoffSections } from "../../src/services/compactionSections.ts";
import { buildCompactionSummary, MAX_SUMMARY_CHARS } from "../../src/services/compactionSummary.ts";
import {
  buildEpochTranscript,
  buildSummarizerPrompt,
} from "../../src/services/agent/handoffSummarizer.ts";

const makeDb = (): Database => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  return db;
};

const makeThread = (overrides: Partial<Thread> = {}): Thread => ({
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  projectName: "repo",
  title: "Autonomous run",
  runtime: "local",
  branch: "main",
  cwd: "/tmp/repo",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-sonnet",
  },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  ...overrides,
});

const turn = (index: number, overrides: Partial<ThreadTurn> = {}): ThreadTurn => ({
  id: TurnId.make(`turn-${index}`),
  threadId: ThreadId.make("thread-1"),
  sessionEpoch: 1,
  userMessage: `user ${index}`,
  assistantMessage: `assistant ${index}`,
  thinkingText: "",
  status: "completed",
  startedAt: "2026-12-01T00:00:00Z",
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "m" },
  activities: [],
  approvals: [],
  ...overrides,
});

const priorHandoff = (goal: string): string =>
  [
    "# Session handoff (epoch 0 -> 1)",
    "Thread: Autonomous run (repo, branch main, runtime local)",
    "",
    "## Goal / Focus",
    goal,
    "## Key Decisions & Rationale",
    "- Keep the old decision.",
  ].join("\n");

const sectionText = (summary: string, heading: string): string =>
  (parseHandoffSections(summary).get(heading) ?? []).join("\n");

describe("autonomous handoff preservation", () => {
  it("leads with a new substantive multi-line request instead of a stale carried goal", () => {
    const db = makeDb();
    const request = [
      "Please handle every item in this release:",
      "1. Fix the retry bug in apps/server/src/retry.ts",
      "2. Add regression tests for the queue",
      "3. Open a PR for the batch runner",
      "4. Wait for CI and fix every failing check",
    ].join("\n");
    const summary = buildCompactionSummary({
      db,
      thread: makeThread({
        sessionEpoch: 1,
        activeSummary: priorHandoff("Started from: Old epoch request"),
      }),
      turns: [
        turn(0, {
          origin: "system",
          userMessage: "System wakeup: check status",
          assistantMessage: "Checked.",
        }),
        turn(1, { origin: "user", userMessage: request, assistantMessage: "Working on item 1." }),
        turn(2, {
          origin: "system",
          userMessage: "System wakeup: keep going",
          assistantMessage: "Still going.",
        }),
      ],
    });
    const goal = sectionText(summary, "Goal / Focus");

    expect(goal).toContain("Please handle every item in this release:");
    expect(goal).toContain("1. Fix the retry bug in apps/server/src/retry.ts");
    expect(goal).toContain("4. Wait for CI and fix every failing check");
    expect(goal).toContain("Started from: Old epoch request");
    expect(goal).not.toContain("System wakeup");
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
  });

  it("preserves focus alongside the substantive request", () => {
    const db = makeDb();
    const summary = buildCompactionSummary({
      db,
      thread: makeThread({ sessionEpoch: 1 }),
      turns: [
        turn(0, {
          origin: "user",
          userMessage: "Ship three PRs: auth, billing, and search.",
        }),
      ],
      focus: "Billing rollout",
    });
    const goal = sectionText(summary, "Goal / Focus");
    expect(goal).toContain("Focus: Billing rollout");
    expect(goal).toContain("Ship three PRs: auth, billing, and search.");
  });

  it("falls back to carried goals when the current epoch only has wakeups and short replies", () => {
    const db = makeDb();
    const summary = buildCompactionSummary({
      db,
      thread: makeThread({
        sessionEpoch: 1,
        activeSummary: priorHandoff("Started from: Keep shipping every PR item"),
      }),
      turns: [
        turn(0, { origin: "system", userMessage: "Wakeup prompt that should not be the goal" }),
        turn(1, { origin: "user", userMessage: "ok", assistantMessage: "Continuing." }),
      ],
    });
    const goal = sectionText(summary, "Goal / Focus");
    expect(goal).toContain("Started from: Keep shipping every PR item");
    expect(goal).not.toContain("Wakeup prompt");
    expect(goal).not.toContain("ok");
  });

  it("records open work from the latest assistant reply after a successful turn", () => {
    const db = makeDb();
    const summary = buildCompactionSummary({
      db,
      thread: makeThread({ sessionEpoch: 1 }),
      turns: [
        turn(0, {
          origin: "user",
          userMessage: "Finish all open PRs today.",
          assistantMessage:
            "Merged PR #1. Remaining: open PR #2 and PR #3. TODO: update the release notes.",
        }),
      ],
    });
    const openWork = sectionText(summary, "Open Work & Blockers");
    expect(openWork).toContain("Remaining: open PR #2 and PR #3.");
    expect(openWork).toContain("TODO: update the release notes.");
  });

  it("keeps multi-step requests open until completion is explicit", () => {
    const db = makeDb();
    const inProgress = buildCompactionSummary({
      db,
      thread: makeThread({ sessionEpoch: 1 }),
      turns: [
        turn(0, {
          origin: "user",
          userMessage: "1. Fix tests\n2. Open PR\n3. Watch CI",
          assistantMessage: "Done.",
        }),
      ],
    });
    expect(sectionText(inProgress, "Open Work & Blockers")).toContain("multi-step");

    const finished = buildCompactionSummary({
      db,
      thread: makeThread({ sessionEpoch: 1 }),
      turns: [
        turn(0, {
          origin: "user",
          userMessage: "1. Fix tests\n2. Open PR\n3. Watch CI",
          assistantMessage: "All requested items are done and CI is green.",
        }),
      ],
    });
    expect(sectionText(finished, "Open Work & Blockers")).toBe("");
  });

  it("does not invent open work for a normal completed single-step turn", () => {
    const db = makeDb();
    const summary = buildCompactionSummary({
      db,
      thread: makeThread({ sessionEpoch: 1 }),
      turns: [
        turn(0, {
          origin: "user",
          userMessage: "Rename the parser helper.",
          assistantMessage: "Renamed the helper and updated callers.",
        }),
      ],
    });
    expect(parseHandoffSections(summary).has("Open Work & Blockers")).toBe(false);
  });

  it("keeps a long latest user request in the summarizer prompt even when newer turns evict it from the transcript window", () => {
    const longRequest = [
      "Implement the complete autonomous release checklist:",
      ...Array.from(
        { length: 50 },
        (_, index) => `${index + 1}. Complete release item ${index + 1} ${"x".repeat(30)}`,
      ),
      "Do not stop until every item is verified.",
    ].join("\n");
    const turns = [
      turn(0, { origin: "user", userMessage: longRequest, assistantMessage: "Started." }),
      ...Array.from({ length: 36 }, (_, index) =>
        turn(index + 1, {
          origin: "system",
          userMessage: `System wakeup ${index} ${"w".repeat(120)}`,
          assistantMessage: `Progress update ${index} ${"z".repeat(900)}`,
        }),
      ),
    ];
    const transcript = buildEpochTranscript(turns);

    expect(transcript).toContain("<active_request>");
    expect(transcript).toContain(longRequest);
    expect(transcript).toContain("older turns shortened to one line each");
    expect(transcript.length).toBeLessThanOrEqual(24_200);

    const prompt = buildSummarizerPrompt({
      thread: makeThread({ sessionEpoch: 1 }),
      draft: "## Goal / Focus\nDraft goal.",
      transcript,
    });
    expect(prompt.match(/<active_request>/g)).toHaveLength(1);
    expect(prompt).toContain(longRequest);
    expect(prompt).toContain("autonomy intent");
  });

  it("shows the summarizer the whole prior handoff, not just its start", () => {
    const activeSummary = `## Goal / Focus\n${"g".repeat(9_000)}\n## Open Work & Blockers\n- LATE_ITEM`;
    const prompt = buildSummarizerPrompt({
      thread: makeThread({ sessionEpoch: 2, activeSummary }),
      draft: "## Goal / Focus\nDraft.",
      transcript: "",
    });
    expect(prompt).toContain("LATE_ITEM");
  });

  it("omits active_request when an epoch only contains system wakeups", () => {
    const turns = [
      turn(0, {
        origin: "system",
        userMessage: "Scuttle woke you: every worker you delegated has settled.",
        assistantMessage: "Checked worker results.",
      }),
    ];
    const transcript = buildEpochTranscript(turns);
    expect(transcript).not.toContain("<active_request>");

    const prompt = buildSummarizerPrompt({
      thread: makeThread({
        sessionEpoch: 2,
        activeSummary: "## Goal / Focus\nStarted from: Ship all three PRs end to end.",
      }),
      draft: "## Goal / Focus\nStarted from: Ship all three PRs end to end.",
      transcript,
    });
    expect(prompt).not.toContain("<active_request>");
    expect(prompt).toContain("Ship all three PRs end to end.");
  });

  it("drops carried reply-derived open work once the latest reply reports completion and ignores 'No blockers'", () => {
    const db = makeDb();
    const epoch1 = buildCompactionSummary({
      db,
      thread: makeThread({ sessionEpoch: 1 }),
      turns: [
        turn(0, {
          origin: "user",
          userMessage: "Ship PR A and PR B.",
          assistantMessage: "Merged PR A. Remaining: open PR B.",
        }),
      ],
    });
    expect(sectionText(epoch1, "Open Work & Blockers")).toContain("Remaining: open PR B.");

    const epoch2 = buildCompactionSummary({
      db,
      thread: makeThread({ sessionEpoch: 2, activeSummary: epoch1 }),
      turns: [
        turn(1, {
          sessionEpoch: 2,
          origin: "system",
          userMessage: "[PR Watch Update] PR B merged",
          assistantMessage: "Opened and merged PR B. All requested items are done. No blockers.",
        }),
      ],
    });
    expect(sectionText(epoch2, "Open Work & Blockers")).toBe("");
  });

  it("sanitizes Markdown headings inside user requests so a second rollover keeps all items", () => {
    const db = makeDb();
    const requestWithHeadings = [
      "Ship the release",
      "## Requirements",
      "1. Fix auth",
      "2. Fix billing",
      "## Open Work & Blockers",
      "3. Update docs",
    ].join("\n");
    const epoch1 = buildCompactionSummary({
      db,
      thread: makeThread({ sessionEpoch: 1 }),
      turns: [
        turn(0, {
          origin: "user",
          userMessage: requestWithHeadings,
          assistantMessage: "Started working on auth.",
        }),
      ],
    });
    const epoch2 = buildCompactionSummary({
      db,
      thread: makeThread({ sessionEpoch: 2, activeSummary: epoch1 }),
      turns: [
        turn(1, {
          sessionEpoch: 2,
          origin: "user",
          userMessage: "ok",
          assistantMessage: "Continuing.",
        }),
      ],
    });
    const goal = sectionText(epoch2, "Goal / Focus");
    expect(goal).toContain("1. Fix auth");
    expect(goal).toContain("2. Fix billing");
    expect(goal).toContain("3. Update docs");
    expect(sectionText(epoch2, "Open Work & Blockers")).not.toContain("3. Update docs");
  });

  it("shrinks the goal budget so live state sections are never truncated", () => {
    const db = makeDb();
    const now = "2026-12-01T00:00:00Z";
    const thread = makeThread({ sessionEpoch: 1 });
    const agentId = AgentId.make("agent-1");
    db.query(
      "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'repo', '/tmp/repo', 1, 'main', ?, ?)",
    ).run(thread.projectId, now, now);
    insertThreadRow(db, {
      id: thread.id,
      projectId: thread.projectId,
      projectName: thread.projectName,
      title: thread.title,
      runtime: thread.runtime,
      branch: thread.branch,
      cwd: thread.cwd,
      modelSelection: thread.modelSelection,
      runtimeMode: thread.runtimeMode,
      interactionMode: thread.interactionMode,
      status: thread.status,
      now,
    });
    insertAgent(db, {
      id: agentId,
      kind: "lead",
      projectId: thread.projectId,
      projectName: thread.projectName,
      projectPath: thread.cwd,
      name: "Lead",
      purpose: "Ship",
      primaryThreadId: thread.id,
      runtime: "local",
      modelSelection: thread.modelSelection,
      modelStack: {},
      instructionsMd: "",
      pinned: false,
      needsAttention: false,
      createdAt: now,
      updatedAt: now,
    });
    for (let i = 0; i < 6; i += 1) {
      insertMemory(db, {
        id: AgentMemoryId.make(`mem-${i}`),
        agentId,
        category: "decision",
        title: `Invariant ${i}`,
        content: "i".repeat(160),
        pinned: true,
        source: "user",
        createdAt: now,
        updatedAt: now,
      });
    }
    for (let i = 0; i < 6; i += 1) {
      insertIssue(db, {
        id: AgentIssueId.make(`iss-${i}`),
        agentId,
        key: `AUTO-${i + 1}`,
        title: `Critical open issue ${i + 1}`,
        description: "",
        state: "in_progress",
        priority: "high",
        assignee: { kind: "agent", agentId },
        createdBy: "user",
        labels: [],
        createdAt: now,
        updatedAt: now,
      });
    }

    const hugeRequest = Array.from(
      { length: 40 },
      (_, i) => `${i + 1}. Complete huge release checklist item ${i + 1} ${"q".repeat(55)}`,
    ).join("\n");
    const summary = buildCompactionSummary({
      db,
      thread,
      turns: [
        turn(0, {
          origin: "user",
          userMessage: hugeRequest,
          assistantMessage: "Merged item 1. Remaining: items 2 through 40.",
        }),
      ],
    });
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
    expect(summary).toContain("## Open Issues");
    expect(summary).toContain("AUTO-1");
  });
});
