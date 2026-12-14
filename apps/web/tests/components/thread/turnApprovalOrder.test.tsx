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
        returnFocusId="composer"
        onRespondApproval={async () => undefined}
      />
    </LeadIdentityContext>,
  );

const receiptFrame = (html: string) =>
  /<div class="([^"]*)"><div data-card-surface="" class="[^"]*"><section ([^>]*)data-question-receipt/.exec(
    html,
  );

describe("turn approval order", () => {
  it("puts a pending permission after the reply streamed before the tool call", () => {
    const html = render(turn([permission()]));
    const reply = html.indexOf(REPLY);
    const card = html.indexOf('data-approval-id="write"');

    expect(reply).toBeGreaterThan(-1);
    expect(card).toBeGreaterThan(reply);
  });

  it("keeps an answered question's receipt above the reply", () => {
    const html = render(turn([answeredQuestion, permission()], { status: "completed" }));
    const receipt = html.indexOf('data-question-receipt="answered"');

    expect(receipt).toBeGreaterThan(-1);
    expect(receipt).toBeLessThan(html.indexOf(REPLY));
    expect(html).toContain("Fly.io");
  });

  it("lays a bot's answered question in the bot's column, never on the user's side", () => {
    const frame = receiptFrame(render(turn([answeredQuestion], { status: "completed" }), LEAD));

    expect(frame?.[1]).toBe("ml-8");
    expect(frame?.[2]).not.toContain("ml-auto");
  });

  it("starts a plain thread's answered question at the reply's left edge", () => {
    const frame = receiptFrame(render(turn([answeredQuestion], { status: "completed" })));

    expect(frame?.[1]).toBe("");
    expect(frame?.[2]).not.toContain("ml-auto");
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
