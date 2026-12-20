import { describe, expect, test } from "bun:test";
import type { ActivityItem, ModelSelection, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { LeadIdentityContext } from "../../../src/components/agents/leadIdentity.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadTurnView } from "@/components/thread/ThreadTurnView.tsx";

const LEAD = { name: "Crab", avatar: { shape: "orb", color: "pink" }, face: null } as const;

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

const render = (turn: ThreadTurn, agent: boolean) =>
  renderToStaticMarkup(
    <LeadIdentityContext value={agent ? LEAD : null}>
      <ThreadTurnView
        turn={turn}
        returnFocusId="composer"
        onRespondApproval={async () => undefined}
      />
    </LeadIdentityContext>,
  );

describe("ThreadTurnView inter-agent messages", () => {
  test("renders inbound MCP and peer messages as Received message cards without transport chrome", () => {
    const turn = makeTurn({
      origin: "agent",
      userMessage:
        "[Message from Crab via the Scuttle MCP server]:\nPlease verify **cross-machine** sync.",
      assistantMessage: "Starting verification now.",
    });
    const html = render(turn, true);

    const plain = render(turn, false);
    expect(plain).toMatch(/Received message from <span[^>]*>Crab<\/span>/);
    expect(plain).toContain("cross-machine");
    expect(plain).not.toMatch(/data-agent-message|bot-identicon|via the Scuttle MCP server/);

    expect(html).toContain('data-agent-message="received"');
    expect(html).toContain("Received message from");
    expect(html).toContain(">Crab<");
    expect(html).not.toContain("via the Scuttle MCP server");
    expect(html).toMatch(/<strong[^>]*>cross-machine<\/strong>/);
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
    const html = render(turn, true);

    const plain = render(turn, false);
    expect(plain).toContain('aria-expanded="false"');
    expect(plain).not.toContain("data-agent-message");

    expect(html).toContain('data-agent-message="sent"');
    expect(html).toContain('data-agent-message-status="sent"');
    expect(html).toContain('data-agent-message-status="sending"');
    expect(html).toContain("Sent message to");
    expect(html).toContain(">Crab<");
    expect(html).toContain("Check the macOS installer signing.");
    expect(html).toContain("Sending message to");
    expect(html).toContain(">Scout<");
  });
});
