import { describe, expect, it } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type LeadIdentity,
  LeadIdentityContext,
} from "../../../src/components/agents/leadIdentity.ts";
import { ThreadTurnView } from "../../../src/components/thread/ThreadTurnView.tsx";

const AT = "2026-12-04T00:00:00.000Z";

const turn = (assistantMessage: string, status: ThreadTurn["status"]): ThreadTurn => ({
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "Explain the loop",
  assistantMessage,
  thinkingText: "",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  activities: [],
  approvals: [],
  status,
  startedAt: AT,
});

const BOT: LeadIdentity = { name: "Scout", avatar: deriveBotAvatar("scout"), face: null };

const render = (value: ThreadTurn, lead: LeadIdentity | null = null) =>
  renderToStaticMarkup(
    <LeadIdentityContext value={lead}>
      <ThreadTurnView
        latestReply
        turn={value}
        returnFocusId="composer"
        onRespondApproval={async () => undefined}
      />
    </LeadIdentityContext>,
  );

describe("a reply that stopped or failed", () => {
  for (const status of ["interrupted", "failed"] as const) {
    it(`keeps ordinary bracketed text on a ${status} turn`, () => {
      expect(render(turn("Range is [0, 5) for the loop.", status))).toContain(
        "Range is [0, 5) for the loop.",
      );
      expect(render(turn("See the note [1]", status))).toContain("See the note [1]");
    });

    it(`drops a link cut off mid-destination on a ${status} turn`, () => {
      const html = render(turn("See [the PR](https://github.com/o/r/pu", status));

      expect(html).not.toContain("github.com");
      expect(html).toContain("See");
    });
  }
});

describe("a lead's wake-up that sent the user nothing", () => {
  const wakeup = (text: string): ThreadTurn => ({ ...turn(text, "completed"), origin: "system" });

  it("takes no space in the chat", () => {
    expect(render(wakeup(""), BOT)).toContain('data-turn-silent=""');
  });

  it("stays when it said something, still runs, stopped, or belongs to a plain thread", () => {
    for (const html of [
      render(wakeup("Both workers finished."), BOT),
      render({ ...wakeup(""), status: "running" }, BOT),
      render({ ...wakeup(""), status: "interrupted" }, BOT),
      render(turn("", "completed"), BOT),
      render(wakeup("")),
    ])
      expect(html).not.toContain("data-turn-silent");
  });
});

describe("message delivery", () => {
  it("shows work without a reply row while the assistant has no text", () => {
    for (const text of ["", " \r\n\t"]) {
      const html = render(turn(text, "running"));
      expect(html).toContain('data-work-row="working"');
      expect(html).not.toContain("data-typing-bubble");
      expect(html).not.toContain("response-prose");
    }
  });

  it("shows a bot's typing bubble instead of an unfinished paragraph", () => {
    const first = render(turn("The first", "running"), BOT);
    expect(first).toContain("data-typing-bubble");
    expect(first).not.toContain("The first");
    const next = render(turn("The first message.\n\nThe sec", "running"), BOT);
    expect(next).toContain("bot-identicon");
    expect(next).toContain("data-message-bubble");
    expect(next).toContain("The first message.");
    expect(next).not.toContain("The sec");
    expect(next).toContain("data-typing-bubble");
    const done = render(turn("The first message.\n\nThe second.", "completed"), BOT);
    expect(done).toContain("The second.");
    expect(done).not.toContain("data-typing-bubble");
  });

  it("streams a plain thread's text directly while its work row stays live", () => {
    const html = render(turn("The first", "running"));
    expect(html).toContain('data-work-row="working"');
    expect(html).not.toContain("data-typing-bubble");
    expect(html).toContain("The first");

    const next = render(turn("The first message.\n\nThe sec", "running"));
    expect(next).toContain("The first message.");
    expect(next).toContain("The sec");
    expect(next).not.toContain("data-typing-bubble");
  });

  it("keeps blank lines inside unfinished code out of the transcript", () => {
    const html = render(turn("Example.\r\n\r\n```ts\nconst partial = 1;\n\nmore", "running"), BOT);
    expect(html).toContain("Example.");
    expect(html).not.toContain("partial");
  });
});

describe("a thread beside a bot chat", () => {
  const answered = turn("Done.", "completed");

  it("sets a thread's reply as plain prose and a bot's as message bubbles", () => {
    expect(render(answered)).not.toContain("data-message-bubbles");
    expect(render(answered, BOT)).toContain("data-message-bubbles");
  });

  it("puts a thread's prompt on a neutral card with its time beside it", () => {
    const html = render(answered);
    expect(html).toContain("bg-composer");
    expect(html).not.toContain("bg-primary");
    expect(html).toContain(`<time dateTime="${AT}"`);
  });

  it("keeps the blue bubble for what the user texts a bot", () => {
    const html = render(answered, BOT);
    expect(html).toContain("bg-primary");
    expect(html).not.toContain("<time");
  });
});
