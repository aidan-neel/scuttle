import { describe, expect, test } from "bun:test";
import type { ActivityItem, ModelSelection, ThreadTurn } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ActivityId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { ThreadTurnView } from "@/components/thread/ThreadTurnView.tsx";

const NOW = "2026-12-17T10:15:00.000Z";
const THREAD_ID = ThreadId.make("thread_1");
const TURN_ID = TurnId.make("turn_1");
const MODEL: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-sonnet-4-6",
};

const makeActivity = (
  id: string,
  fields: Pick<ActivityItem, "label" | "activeLabel" | "status"> & {
    readonly detail?: string;
    readonly completedAt?: string;
  },
): ActivityItem => ({
  id: ActivityId.make(id),
  turnId: TURN_ID,
  threadId: THREAD_ID,
  kind: "tool",
  startedAt: NOW,
  ...fields,
});

const makeTurn = (
  fields: Pick<ThreadTurn, "userMessage" | "assistantMessage"> & {
    readonly origin?: ThreadTurn["origin"];
    readonly activities?: ReadonlyArray<ActivityItem>;
  },
): ThreadTurn => ({
  id: TURN_ID,
  threadId: THREAD_ID,
  userMessage: fields.userMessage,
  assistantMessage: fields.assistantMessage,
  thinkingText: "",
  modelSelection: MODEL,
  status: "completed",
  activities: fields.activities ?? [],
  approvals: [],
  startedAt: NOW,
  completedAt: "2026-12-17T10:15:05.000Z",
  ...(fields.origin === undefined ? {} : { origin: fields.origin }),
});

describe("ThreadTurnView inter-agent messages", () => {
  test("renders inbound MCP and peer messages as a labelled bubble without transport chrome", () => {
    const html = renderToStaticMarkup(
      createElement(ThreadTurnView, {
        turn: makeTurn({
          origin: "agent",
          userMessage:
            "[Message from Crab via the Scuttle MCP server]:\nPlease verify **cross-machine** sync.",
          assistantMessage: "Starting verification now.",
        }),
        returnFocusId: "composer",
        onRespondApproval: async () => undefined,
      }),
    );

    expect(html).toContain('data-agent-message="received"');
    expect(html).toMatch(/<p[^>]*>From Crab<\/p>/);
    expect(html).not.toContain("via the Scuttle MCP server");
    expect(html).toMatch(/<strong[^>]*>cross-machine<\/strong>/);
  });

  test("renders outbound sent and live sending agent messages inline in the turn", () => {
    const html = renderToStaticMarkup(
      createElement(ThreadTurnView, {
        turn: makeTurn({
          userMessage: "Coordinate with Crab and Scout.",
          assistantMessage: "Messages dispatched.",
          activities: [
            makeActivity("act_sent", {
              label: "Sent message to Crab",
              activeLabel: "Sending message to Crab",
              detail: "Check the macOS installer signing.",
              status: "completed",
              completedAt: "2026-12-17T10:15:02.000Z",
            }),
            makeActivity("act_sending", {
              label: "Sending message to Scout",
              activeLabel: "Sending message to Scout",
              detail: "Audit the Windows updater flow.",
              status: "running",
            }),
          ],
        }),
        returnFocusId: "composer",
        onRespondApproval: async () => undefined,
      }),
    );

    expect(html).toContain('data-agent-message="sent"');
    expect(html).toContain('data-agent-message-status="sent"');
    expect(html).toContain('data-agent-message-status="sending"');
    expect(html).toMatch(/<p[^>]*>To Crab<\/p>/);
    expect(html).toContain("Check the macOS installer signing.");
    expect(html).toMatch(/<p[^>]*>To Scout<\/p>/);
    expect(html).toContain("Sending");
  });

  test("names both ends of a handoff in a bot's conversation", () => {
    const html = renderToStaticMarkup(
      createElement(
        LeadIdentityContext,
        { value: { name: "Harbor", avatar: deriveBotAvatar("harbor"), face: null } },
        createElement(ThreadTurnView, {
          turn: makeTurn({
            origin: "agent",
            userMessage: "[Peer message from Moss]:\nRefunds have the same gap.",
            assistantMessage: "On it.",
          }),
          returnFocusId: "composer",
          onRespondApproval: async () => undefined,
        }),
      ),
    );

    expect(html).toMatch(/<p[^>]*>Moss to Harbor<\/p>/);
  });
});
