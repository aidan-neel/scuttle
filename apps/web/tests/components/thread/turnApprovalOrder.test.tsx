import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { describe, expect, it } from "bun:test";
import type { PendingApproval, ThreadTurn } from "@scuttle/contracts";
import { ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type LeadIdentity,
  LeadIdentityContext,
} from "../../../src/components/agents/leadIdentity.ts";
import { ThreadTurnView } from "../../../src/components/thread/ThreadTurnView.tsx";

const AT = "2026-12-04T00:00:00.000Z";
const THREAD_ID = ThreadId.make("thread-1");
const TURN_ID = TurnId.make("turn-1");
const REPLY = "Here are the numbers you asked for";

const permission = (overrides: Partial<PendingApproval> = {}): PendingApproval => ({
  id: ApprovalId.make("write"),
  threadId: THREAD_ID,
  turnId: TURN_ID,
  kind: "permission",
  title: "Approve Write",
  description: "deny.txt",
  options: [
    { id: "allow", label: "Allow" },
    { id: "decline", label: "Deny" },
  ],
  status: "pending",
  createdAt: AT,
  ...overrides,
});

const answeredQuestion: PendingApproval = {
  id: ApprovalId.make("ask"),
  threadId: THREAD_ID,
  turnId: TURN_ID,
  kind: "question",
  title: "Claude needs your input",
  options: [],
  questions: [
    {
      id: "target",
      header: "Target",
      question: "Where should it deploy?",
      options: [{ id: "fly", label: "Fly.io" }],
    },
  ],
  answers: { target: "fly" },
  status: "resolved",
  createdAt: AT,
};

const turn = (
  approvals: ReadonlyArray<PendingApproval>,
  overrides: Partial<ThreadTurn> = {},
): ThreadTurn => ({
  id: TURN_ID,
  threadId: THREAD_ID,
  userMessage: "Write the numbers, then create deny.txt",
  assistantMessage: REPLY,
  thinkingText: "",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  activities: [],
  approvals,
  status: "running",
  startedAt: AT,
  ...overrides,
});

const LEAD: LeadIdentity = { name: "Pip", avatar: { shape: "orb", color: "pink" }, face: null };

const render = (value: ThreadTurn, lead: LeadIdentity | null = null) =>
  renderToStaticMarkup(
    <LeadIdentityContext value={lead}>
      <ThreadTurnView
        turn={value}
        latestReply
        returnFocusId="composer"
        onRespondApproval={async () => undefined}
      />
    </LeadIdentityContext>,
  );

describe("turn approval order", () => {
  it("shows steering in order even when the worker brief hides the original prompt", () => {
    const value = turn([], {
      status: "completed",
      assistantMessage: "BeforeAfter",
      steeringMessages: [
        {
          id: "1",
          origin: "agent",
          prompt: "Message from your parent while you work:\n\nParent update",
          createdAt: AT,
          assistantMessageOffset: 6,
        },
        { id: "2", origin: "user", prompt: "User reply", createdAt: AT, assistantMessageOffset: 6 },
      ],
    });
    const html = renderToStaticMarkup(
      <ThreadTurnView
        hidePrompt
        turn={value}
        agentPromptAuthor="Pip"
        returnFocusId="composer"
        onRespondApproval={async () => undefined}
      />,
    );
    expect(html).not.toContain(value.userMessage);
    expect(html).toContain("Pip");
    expect(html.indexOf("Parent update")).toBeGreaterThan(html.indexOf("Before"));
    expect(html.indexOf("User reply")).toBeGreaterThan(html.indexOf("Parent update"));
    expect(html.indexOf("After")).toBeGreaterThan(html.indexOf("User reply"));
  });
  it("puts a pending permission after the reply streamed before the tool call", () => {
    const html = render(turn([permission()]));
    const reply = html.indexOf(REPLY);
    const card = html.indexOf('data-approval-id="write"');

    expect(reply).toBeGreaterThan(-1);
    expect(card).toBeGreaterThan(reply);
  });

  it.each([LEAD, null])(
    "places answers between the surrounding messages in their column",
    (lead) => {
      const before = "Which target?\r\n\r\nI can use Fly.";
      const question = { ...answeredQuestion, assistantMessageOffset: before.length };
      const html = render(
        turn([question], { status: "completed", assistantMessage: before + "\r\n\r\nDeployed." }),
        lead,
      );
      const column = html.indexOf("data-assistant-messages");
      expect(column).toBeGreaterThan(-1);
      expect(html.indexOf("I can use Fly.")).toBeGreaterThan(column);
      expect(html.indexOf("Fly.io")).toBeGreaterThan(html.indexOf("I can use Fly."));
      expect(html.indexOf("Deployed.")).toBeGreaterThan(html.indexOf("Fly.io"));
      expect(html).not.toContain('data-card-surface="" class="pb-3"');
      expect(html.slice(column).match(/ml-9/g) ?? []).toHaveLength(lead ? 1 : 0);
    },
  );

  it("keeps legacy receipts after text and anchors the avatar to the last bubble", () => {
    const html = render(
      turn([answeredQuestion], {
        status: "completed",
        assistantMessage: "First.\n\nLast.\n\n~~~\ncode\n~~~",
      }),
      LEAD,
    );
    expect(html.indexOf("Fly.io")).toBeGreaterThan(html.indexOf("Last."));
    expect(html).toMatch(
      /data-message-bubble=""[^>]*><p[^>]*>Last\.<\/p><div data-reply-avatar=""/,
    );
    expect(html.match(/data-reply-avatar/g)).toHaveLength(1);
  });

  it("keeps an offset of zero before text and never orphans the avatar", () => {
    const first = { ...answeredQuestion, assistantMessageOffset: 0 };
    const html = render(turn([first], { status: "completed" }), LEAD);
    expect(html.indexOf("Fly.io")).toBeLessThan(html.indexOf(REPLY));
    expect(render(turn([first], { assistantMessage: "" }), LEAD)).not.toContain(
      "data-reply-avatar",
    );
  });

  it("keeps a pending question in the composer and flushes the text above it", () => {
    const html = render(turn([{ ...answeredQuestion, status: "pending" }]), LEAD);
    expect(html).toContain(REPLY);
    expect(html).toContain("Waiting for an answer");
    expect(html).not.toContain("data-question-receipt");
    expect(html).not.toContain("data-typing-bubble");
  });

  it("keeps an answer at the start of a new line when the stream already sent the newline", () => {
    const before = "Which one?\r\n";
    const question = { ...answeredQuestion, assistantMessageOffset: before.length };
    const html = render(
      turn([question], { status: "completed", assistantMessage: before + "Using Fly." }),
      LEAD,
    );

    expect(html.indexOf("Fly.io")).toBeGreaterThan(html.indexOf("Which one?"));
    expect(html.indexOf("Using Fly.")).toBeGreaterThan(html.indexOf("Fly.io"));
  });

  it("snaps inside a fence to its end and splits ordinary text on a line break", () => {
    const text = "~~~ts\nconst value = 1;\n\nuse(value);\n~~~\n\nOne line\nAnother line";
    const html = render(
      turn(
        [
          { ...answeredQuestion, assistantMessageOffset: 10 },
          {
            ...answeredQuestion,
            id: ApprovalId.make("second"),
            assistantMessageOffset: text.indexOf("line") + 2,
            answers: { target: "Elsewhere" },
          },
        ],
        { status: "completed", assistantMessage: text },
      ),
      LEAD,
    );
    expect(html.indexOf("Fly.io")).toBeGreaterThan(html.indexOf("</pre>"));
    expect(html.indexOf("One line")).toBeGreaterThan(html.indexOf("Fly.io"));
    expect(html.indexOf("Elsewhere")).toBeGreaterThan(html.indexOf("One line"));
    expect(html.indexOf("Another line")).toBeGreaterThan(html.indexOf("Elsewhere"));
  });

  it("leaves nothing behind once the permission is answered", () => {
    const html = render(turn([permission({ status: "resolved" })], { status: "completed" }));

    expect(html).toContain(REPLY);
    expect(html).not.toContain("data-approval-id");
  });
});

it("opens only a permission that arrives after the turn mounts", async () => {
  GlobalRegistrator.register();
  const { createRoot } = await import("react-dom/client");
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const show = (key: string, approvals: ReadonlyArray<PendingApproval>) =>
    act(async () =>
      root.render(
        <ThreadTurnView
          key={key}
          turn={turn(approvals)}
          returnFocusId="composer"
          onRespondApproval={async () => undefined}
        />,
      ),
    );
  const surface = () => host.querySelector<HTMLElement>("[data-card-surface]");
  try {
    await show("loaded", [permission()]);
    expect(surface()?.style.opacity).toBe("");
    expect(surface()?.parentElement?.style.height).toBe("");

    await show("live", []);
    expect(surface()).toBeNull();
    await show("live", [permission()]);
    expect(surface()?.style.opacity).toBe("0");
    expect(surface()?.parentElement?.style.height).toBe("0px");
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  }
});
