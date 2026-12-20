import { describe, expect, it } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadTurnView } from "../../../src/components/thread/ThreadTurnView.tsx";
import { LeadIdentityContext } from "../../../src/components/agents/leadIdentity.ts";

const LEAD = { name: "Crab", avatar: { shape: "orb", color: "pink" }, face: null } as const;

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

const render = (value: ThreadTurn, agent = false) =>
  renderToStaticMarkup(
    <LeadIdentityContext value={agent ? LEAD : null}>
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

describe("message delivery", () => {
  it("shows work without a reply row while the assistant has no text", () => {
    for (const text of ["", " \r\n\t"]) {
      const html = render(turn(text, "running"));
      expect(html).toContain('data-work-row="working"');
      expect(html).not.toContain("data-typing-bubble");
      expect(html).not.toContain("response-prose");
    }
  });

  it("streams plain Markdown before the working indicator without bot framing", () => {
    for (const status of ["running", "completed"] as const) {
      const html = render(turn("First.\n\n**Second** paragraph", status));
      expect(html).toMatch(/<strong[^>]*>Second<\/strong> paragraph/);
      expect(html).not.toMatch(
        /bot-identicon|data-reply-avatar|data-message-bubble|data-typing-bubble/,
      );
      if (status === "running") {
        expect(html.indexOf("data-work-live")).toBeGreaterThan(html.indexOf("Second"));
      }
    }
  });

  it("shows a typing bubble instead of an unfinished paragraph", () => {
    const first = render(turn("The first", "running"), true);
    expect(first).toContain("data-typing-bubble");
    expect(first).not.toContain("The first");
    const next = render(turn("The first message.\n\nThe sec", "running"), true);
    expect(next).toContain("bot-identicon");
    expect(next).toContain("data-message-bubble");
    expect(next).toContain("The first message.");
    expect(next).not.toContain("The sec");
    expect(next).toContain("data-typing-bubble");
    const done = render(turn("The first message.\n\nThe second.", "completed"), true);
    expect(done).toContain("The second.");
    expect(done).not.toContain("data-typing-bubble");
  });

  it("keeps blank lines inside unfinished code out of the transcript", () => {
    const html = render(turn("Example.\r\n\r\n```ts\nconst partial = 1;\n\nmore", "running"), true);
    expect(html).toContain("Example.");
    expect(html).not.toContain("partial");
  });
});
