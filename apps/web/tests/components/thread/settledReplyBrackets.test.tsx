import { describe, expect, it } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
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

const render = (value: ThreadTurn) =>
  renderToStaticMarkup(
    <ThreadTurnView
      turn={value}
      returnFocusId="composer"
      onRespondApproval={async () => undefined}
    />,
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
