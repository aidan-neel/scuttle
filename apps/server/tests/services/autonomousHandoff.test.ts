import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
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
    expect(transcript).toContain("earlier turns omitted");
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
});
