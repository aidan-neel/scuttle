import { describe, expect, test } from "bun:test";
import type { ActivityItem, ModelSelection, ThreadTurn } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ActivityId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type LeadIdentity,
  LeadIdentityContext,
} from "../../../src/components/agents/leadIdentity.ts";
import { ThreadTurnView } from "../../../src/components/thread/ThreadTurnView.tsx";

const HARBOR: LeadIdentity = { name: "Harbor", avatar: deriveBotAvatar("harbor"), face: null };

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

const render = (turn: ThreadTurn, lead: LeadIdentity | null = HARBOR) =>
  renderToStaticMarkup(
    <LeadIdentityContext value={lead}>
      <ThreadTurnView
        turn={turn}
        returnFocusId="composer"
        onRespondApproval={async () => undefined}
      />
    </LeadIdentityContext>,
  );

describe("ThreadTurnView inter-agent messages", () => {
  test("renders inbound MCP and peer messages as a labelled bubble without transport chrome", () => {
    const turn = makeTurn({
      origin: "agent",
      userMessage:
        "[Message from Crab via the Scuttle MCP server]:\nPlease verify **cross-machine** sync.",
      assistantMessage: "Starting verification now.",
    });
    const html = render(turn, HARBOR);

    expect(html).toContain('data-agent-message="received"');
    expect(html).toMatch(/<p[^>]*>Crab to Harbor<\/p>/);
    expect(html).not.toContain("via the Scuttle MCP server");
    expect(html).toMatch(/<strong[^>]*>cross-machine<\/strong>/);

    const plain = render(turn, null);
    expect(plain).toContain('data-agent-message="received"');
    expect(plain).toMatch(/<p[^>]*>From Crab<\/p>/);
    expect(plain).not.toContain("via the Scuttle MCP server");
    expect(plain).not.toContain("bot-identicon");
  });

  test("renders outbound sent and live sending agent messages inline in the turn", () => {
    const turn = makeTurn({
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
    });
    const html = render(turn, HARBOR);

    const plain = render(turn, null);
    expect(plain).toContain('aria-expanded="false"');
    expect(plain).not.toContain("data-agent-message");

    expect(html).toContain('data-agent-message="sent"');
    expect(html).toContain('data-agent-message-status="sent"');
    expect(html).toContain('data-agent-message-status="sending"');
    expect(html).toMatch(/<p[^>]*>Harbor to Crab<\/p>/);
    expect(html).toContain("Check the macOS installer signing.");
    expect(html).toMatch(/<p[^>]*>Harbor to Scout<\/p>/);
    expect(html).toContain("Sending");
  });

  test("names both ends of a handoff in a bot's conversation", () => {
    const html = render(
      makeTurn({
        origin: "agent",
        userMessage: "[Peer message from Moss]:\nRefunds have the same gap.",
        assistantMessage: "On it.",
      }),
      HARBOR,
    );

    expect(html).toMatch(/<p[^>]*>Moss to Harbor<\/p>/);
  });
});
