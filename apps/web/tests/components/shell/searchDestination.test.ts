import { describe, expect, test } from "bun:test";
import type { ThreadSearchMatch } from "@scuttle/contracts";
import { AgentId, ProjectId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { messageDestination } from "../../../src/components/shell/searchDestination.ts";

const MATCH: ThreadSearchMatch = {
  threadId: ThreadId.make("thread-1"),
  threadTitle: "Fix login",
  projectId: ProjectId.make("project-1"),
  projectName: "repo",
  branch: "main",
  providerKind: "claude",
  turnId: TurnId.make("turn-7"),
  role: "assistant",
  snippet: "the token expires",
  matchedAt: "2026-12-04T00:00:00.000Z",
};

describe("messageDestination", () => {
  test("opens the thread at the matched turn", () => {
    expect(messageDestination(MATCH, undefined)).toEqual({
      to: "/threads/$threadId",
      params: { threadId: "thread-1" },
      search: { turnId: "turn-7" },
    });
  });

  test("opens a bot's page at the matched turn when the bot owns the thread", () => {
    expect(messageDestination(MATCH, AgentId.make("agent-1"))).toEqual({
      to: "/bots/$agentId",
      params: { agentId: "agent-1" },
      search: { turnId: "turn-7" },
    });
  });

  test("opens a title match without a turn", () => {
    const { turnId: _turnId, ...titleMatch } = MATCH;

    expect(messageDestination({ ...titleMatch, role: "title" }, undefined).search).toEqual({});
  });
});
