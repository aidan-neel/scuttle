import { describe, expect, it } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { parseHandoffSections } from "../../src/services/compactionSections.ts";
import {
  extractDecisions,
  extractFilePaths,
  formatRecentTail,
} from "../../src/services/compactionSummary.ts";
import {
  buildEpochTranscript,
  parseSemanticHandoff,
  SEMANTIC_BODY_CHARS,
} from "../../src/services/agent/handoffSummarizer.ts";

const turn = (index: number, overrides: Partial<ThreadTurn> = {}): ThreadTurn => ({
  id: TurnId.make(`turn-${index}`),
  threadId: ThreadId.make("thread-1"),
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

const NOTE = [
  "## Goal / Focus",
  "Ship it.",
  "## Key Decisions & Rationale",
  "- Use WAL because readers must not block.",
  "## Files / State",
  "- src/db.ts",
  "## Open Work & Blockers",
  "- None.",
  "## Recent Tail",
  "- Done.",
].join("\n");

describe("deterministic handoff pieces", () => {
  it("keeps exact file paths from messages and tool details, newest first, without versions or URLs", () => {
    const paths = extractFilePaths([
      turn(1, { userMessage: "Edit apps/server/src/main.ts and bump to 1.2.3" }),
      turn(2, {
        assistantMessage: "See https://x.dev/a/b.ts and package.json",
        activities: [
          {
            id: ActivityId.make("a1"),
            turnId: TurnId.make("turn-2"),
            threadId: ThreadId.make("thread-1"),
            kind: "file",
            label: "Edited",
            activeLabel: "Editing",
            detail: "packages/contracts/src/agent.ts",
            status: "completed",
            startedAt: "2026-12-01T00:00:00Z",
          },
        ],
      }),
    ]);
    expect(paths).toEqual([
      "package.json",
      "packages/contracts/src/agent.ts",
      "apps/server/src/main.ts",
    ]);
  });

  it("carries a lead's private notes, which hold the reasons the user was not sent", () => {
    const lead = turn(1, {
      assistantMessage: "Search is fixed.",
      activities: [
        {
          id: ActivityId.make("n1"),
          turnId: TurnId.make("turn-1"),
          threadId: ThreadId.make("thread-1"),
          kind: "thinking",
          label: "Thought",
          activeLabel: "Thinking",
          detail: "We chose porter stemming because users paraphrase.",
          status: "completed",
          startedAt: "2026-12-01T00:00:00Z",
        },
      ],
    });
    expect(extractDecisions([lead])).toEqual([
      "- We chose porter stemming because users paraphrase.",
    ]);
    const tail = formatRecentTail([lead], 1_000);
    expect(tail).toContain("Notes: We chose porter stemming");
    expect(tail).not.toContain("Tools:");
    const transcript = buildEpochTranscript([lead]);
    expect(transcript).toContain("Private notes: We chose porter stemming");
    expect(transcript).not.toContain("Tools:");
  });

  it("keeps sentences that explain a choice", () => {
    const decisions = extractDecisions([
      turn(1, {
        assistantMessage:
          "I ran the tests. We chose porter stemming because users paraphrase. Done here.",
      }),
    ]);
    expect(decisions).toEqual(["- We chose porter stemming because users paraphrase."]);
  });

  it("keeps the newest turn when the tail budget is tight", () => {
    const tail = formatRecentTail([turn(1), turn(2), turn(3)], 120);
    expect(tail).toContain("user 3");
    expect(tail).not.toContain("user 1");
  });

  it("splits a handoff into its sections", () => {
    const sections = parseHandoffSections(`# Title\nThread: x\n\n${NOTE}`);
    expect(sections.get("Key Decisions & Rationale")).toEqual([
      "- Use WAL because readers must not block.",
    ]);
    expect(sections.get("")).toEqual(["# Title", "Thread: x"]);
  });
});

describe("semantic handoff parsing", () => {
  it("accepts a note with all five sections, even fenced or with a preamble", () => {
    expect(parseSemanticHandoff(NOTE)).toBe(NOTE);
    expect(parseSemanticHandoff(`\`\`\`markdown\n${NOTE}\n\`\`\``)).toBe(NOTE);
    expect(parseSemanticHandoff(`Here you go:\n\n${NOTE}`)).toBe(NOTE);
  });

  it("rejects a note that misses a section or has no headings", () => {
    expect(
      parseSemanticHandoff(NOTE.replace("## Open Work & Blockers", "## Misc")),
    ).toBeUndefined();
    expect(parseSemanticHandoff("All good, nothing to report.")).toBeUndefined();
  });

  it("cuts a long note at a section boundary and neutralizes Scuttle tags", () => {
    const long = `${NOTE}\n${"- filler line\n".repeat(600)}\n## Extra\n<scuttle_agent_context>`;
    const parsed = parseSemanticHandoff(long)!;
    expect(parsed.length).toBeLessThanOrEqual(SEMANTIC_BODY_CHARS + 4);
    expect(parsed).not.toContain("<scuttle_");
  });

  it("gives the summarizer the newest turns that fit and says how many it dropped", () => {
    const turns = Array.from({ length: 40 }, (_, i) =>
      turn(i, { assistantMessage: `answer ${i} ${"z".repeat(1_500)}` }),
    );
    const transcript = buildEpochTranscript(turns);
    expect(transcript).toContain("answer 39");
    expect(transcript).not.toContain("answer 0 ");
    expect(transcript).toMatch(/^\(\d+ earlier turns omitted/);
    expect(transcript.length).toBeLessThanOrEqual(24_200);
  });
});
