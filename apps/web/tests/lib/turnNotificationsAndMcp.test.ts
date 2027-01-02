import { describe, expect, it } from "bun:test";
import type { ServerPushEvent, Thread, ThreadTurn } from "@scuttle/contracts";
import {
  ActivityId,
  ApprovalId,
  ProjectId,
  ProviderId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import { ROOK } from "../support/captainsIntegrationHarness.tsx";
import {
  buildMcpCreateInput,
  parseKeyValueLines,
  parseMcpServersJson,
  splitArgs,
} from "../../src/components/settings/mcpServersModel.ts";
import { PARTIAL_WAKEUP_PROMPT } from "@scuttle/shared/partialWakeup";
import { createTurnNotificationTracker } from "../../src/lib/turnNotifications.ts";

const THREAD: Thread = {
  id: ThreadId.make("th-1"),
  projectId: ProjectId.make("proj-1"),
  projectName: "Scuttle",
  title: "Refactor notifications",
  runtime: "local",
  branch: "main",
  cwd: "/tmp/scuttle",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-sonnet-4-6",
  },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-11-27T10:00:00.000Z",
  updatedAt: "2026-11-27T10:00:00.000Z",
};

const makeTurn = (status: ThreadTurn["status"], overrides?: Partial<ThreadTurn>): ThreadTurn => ({
  id: TurnId.make("turn-1"),
  threadId: THREAD.id,
  userMessage: "Run tests",
  assistantMessage: "All 472 tests passed.",
  thinkingText: "",
  status,
  startedAt: "2026-11-27T10:00:00.000Z",
  modelSelection: THREAD.modelSelection,
  activities: [],
  approvals: [],
  ...overrides,
});

describe("turnNotificationTracker", () => {
  it("suppresses silent final and PR wakeups only for captains", () => {
    const finish = (thread: Thread, userMessage: string, assistantMessage = "") => {
      const ctx = { activeThreadId: "other", threads: [thread], isWindowFocused: () => true };
      const tracker = createTurnNotificationTracker();
      const wake = { origin: "system", threadId: thread.id, userMessage } as const;
      tracker.evaluateEvents(
        [{ kind: "turn.upserted", turn: makeTurn("running", { ...wake, assistantMessage: "" }) }],
        ctx,
      );
      const turn = makeTurn("completed", {
        ...wake,
        assistantMessage,
        activities: [
          {
            id: ActivityId.make("activity"),
            threadId: thread.id,
            turnId: TurnId.make("turn-1"),
            kind: "tool",
            label: "Checked status",
            activeLabel: "Checking status",
            status: "completed",
            startedAt: THREAD.createdAt,
          },
        ],
      });
      return tracker.evaluateEvents([{ kind: "turn.upserted", turn }], ctx);
    };
    for (const thread of [THREAD, ROOK])
      expect(finish(thread, PARTIAL_WAKEUP_PROMPT)).toHaveLength(0);
    for (const prompt of ["Scuttle woke you: every worker has settled.", "[PR Watch Update] #3"]) {
      expect(finish(THREAD, prompt)).toHaveLength(1);
      expect(finish(ROOK, prompt)).toHaveLength(0);
      expect(finish(ROOK, prompt, "The cache fix landed.")).toHaveLength(1);
    }
  });

  it("notifies once when a running turn finishes in the background and ignores duplicates or interrupts", () => {
    const tracker = createTurnNotificationTracker();
    const ctx = {
      activeThreadId: "other-thread",
      threads: [THREAD],
      isWindowFocused: () => true,
    };

    // Initial completed event without prior running state does not notify
    expect(
      tracker.evaluateEvents(
        [{ kind: "turn.upserted", turn: makeTurn("completed", { id: TurnId.make("old-turn") }) }],
        ctx,
      ),
    ).toHaveLength(0);

    // Running -> completed notifies once
    expect(
      tracker.evaluateEvents([{ kind: "turn.upserted", turn: makeTurn("running") }], ctx),
    ).toHaveLength(0);

    const decisions = tracker.evaluateEvents(
      [{ kind: "turn.upserted", turn: makeTurn("completed") }],
      ctx,
    );
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.title).toBe("Refactor notifications finished");

    // Duplicate completed event is suppressed
    expect(
      tracker.evaluateEvents([{ kind: "turn.upserted", turn: makeTurn("completed") }], ctx),
    ).toHaveLength(0);

    // Interrupted turn does not notify
    const turn2 = TurnId.make("turn-2");
    tracker.evaluateEvents(
      [{ kind: "turn.upserted", turn: makeTurn("running", { id: turn2 }) }],
      ctx,
    );
    expect(
      tracker.evaluateEvents(
        [{ kind: "turn.upserted", turn: makeTurn("interrupted", { id: turn2 }) }],
        ctx,
      ),
    ).toHaveLength(0);
  });

  it("suppresses background-only notifications while focused on the active thread, and alerts on pending approval", () => {
    const tracker = createTurnNotificationTracker();
    const focusedOnSame = {
      activeThreadId: THREAD.id,
      threads: [THREAD],
      isWindowFocused: () => true,
    };
    const unfocused = {
      activeThreadId: THREAD.id,
      threads: [THREAD],
      isWindowFocused: () => false,
    };

    tracker.evaluateEvents([{ kind: "turn.upserted", turn: makeTurn("running") }], focusedOnSame);
    expect(
      tracker.evaluateEvents(
        [{ kind: "turn.upserted", turn: makeTurn("completed") }],
        focusedOnSame,
      ),
    ).toHaveLength(0);

    const approvalEvent: ServerPushEvent = {
      kind: "approval.updated",
      approval: {
        id: ApprovalId.make("app-1"),
        threadId: THREAD.id,
        turnId: TurnId.make("turn-1"),
        kind: "permission",
        title: "Run rm -rf dist",
        options: [{ id: "allow", label: "Allow" }],
        status: "pending",
        createdAt: "2026-11-27T10:01:00.000Z",
      },
    };
    const approvalDecisions = tracker.evaluateEvents([approvalEvent], unfocused);
    expect(approvalDecisions).toHaveLength(1);
    expect(approvalDecisions[0]?.title).toContain("needs input");
  });
});

describe("mcpServersModel", () => {
  it("parses shell-like arguments, key/value lines, and Claude/Cursor mcpServers JSON", () => {
    expect(splitArgs('-y "@modelcontextprotocol/server-postgres" postgres://localhost/db')).toEqual(
      ["-y", "@modelcontextprotocol/server-postgres", "postgres://localhost/db"],
    );
    expect(parseKeyValueLines("API_KEY=abc=123\n# comment\nEMPTY=", "=")).toEqual({
      API_KEY: "abc=123",
      EMPTY: "",
    });
    expect(parseKeyValueLines("Authorization: Bearer tok:123", ":")).toEqual({
      Authorization: "Bearer tok:123",
    });

    const invalid = buildMcpCreateInput({
      name: "scuttle",
      transport: "stdio",
      command: "npx",
      argsText: "",
      envText: "",
      url: "",
      headersText: "",
      projectId: null,
      enabled: true,
    });
    expect(invalid.ok).toBe(false);

    const parsed = parseMcpServersJson(
      JSON.stringify({
        mcpServers: {
          scuttle: { url: "http://ignored" },
          linear: { url: "https://mcp.linear.app/mcp", headers: { Authorization: "Bearer x" } },
          postgres: {
            command: "npx",
            args: ["-y", "@mcp/postgres"],
            env: { PGURL: "postgres://" },
          },
        },
      }),
      null,
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.map((s) => s.name)).toEqual(["linear", "postgres"]);
      expect(parsed.value[0]?.transport).toBe("http");
      expect(parsed.value[1]?.transport).toBe("stdio");
    }
  });
});
