import { describe, expect, it } from "bun:test";
import type { PendingApproval, ThreadTurn } from "@scuttle/contracts";
import { ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalCard } from "../../../src/components/thread/ApprovalCard.tsx";
import { ScrollToEndButton } from "../../../src/components/thread/ScrollToEndButton.tsx";
import {
  findPendingPermissionId,
  isMostlyInView,
} from "../../../src/components/thread/usePendingPermission.ts";

const AT = "2026-11-30T00:00:00.000Z";
const THREAD_ID = ThreadId.make("thread-1");

const approval = (id: string, overrides: Partial<PendingApproval> = {}): PendingApproval => ({
  id: ApprovalId.make(id),
  threadId: THREAD_ID,
  turnId: TurnId.make("turn-1"),
  kind: "permission",
  title: "Run bun test",
  options: [{ id: "allow", label: "Allow once" }],
  status: "pending",
  createdAt: AT,
  ...overrides,
});

const turn = (
  approvals: ReadonlyArray<PendingApproval>,
  overrides: Partial<ThreadTurn> = {},
): ThreadTurn => ({
  id: TurnId.make("turn-1"),
  threadId: THREAD_ID,
  userMessage: "Run the tests",
  assistantMessage: "",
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

describe("findPendingPermissionId", () => {
  it("picks the first unanswered permission when several are waiting", () => {
    const turns = [
      turn([approval("answered", { status: "resolved" }), approval("first"), approval("second")]),
    ];
    expect(findPendingPermissionId(turns)).toBe(ApprovalId.make("first"));
  });

  it("ignores questions, which have their own panel above the composer", () => {
    expect(findPendingPermissionId([turn([approval("q", { kind: "question" })])])).toBeNull();
  });

  it("ignores a permission left behind by a turn that already ended", () => {
    expect(
      findPendingPermissionId([turn([approval("stale")], { status: "interrupted" })]),
    ).toBeNull();
  });
});

describe("isMostlyInView", () => {
  it("needs half of the card, or half of the viewport for a card taller than it", () => {
    expect(isMostlyInView({ height: 120, visibleHeight: 60 }, 600)).toBe(true);
    expect(isMostlyInView({ height: 120, visibleHeight: 59 }, 600)).toBe(false);
    expect(isMostlyInView({ height: 2000, visibleHeight: 300 }, 600)).toBe(true);
    expect(isMostlyInView({ height: 120, visibleHeight: 0 }, 600)).toBe(false);
  });
});

describe("scroll pill", () => {
  const render = (visible: boolean, outOfView: boolean, announcedId: string | null) =>
    renderToStaticMarkup(
      <ScrollToEndButton
        visible={visible}
        onClick={() => undefined}
        permission={{
          outOfView,
          announcedId: announcedId === null ? null : ApprovalId.make(announcedId),
          reveal: () => undefined,
        }}
      />,
    );

  it("asks for input in place of scrolling to the end, even when already at the end", () => {
    const html = render(false, true, "first");
    expect(html).toContain("Input needed</span></span></button>");
    expect(html).not.toContain("Scroll to end");
  });

  it("returns to Scroll to end once the card is visible, without a second announcement", () => {
    const html = render(true, false, "first");
    expect(html).toContain("Scroll to end");
    expect(html.match(/Input needed/g)).toHaveLength(1);
  });

  it("stays out of the way when the reader is at the end and nothing is waiting", () => {
    const html = render(false, false, null);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Input needed");
  });
});

describe("permission card", () => {
  it("can take focus and names what it asks for", () => {
    const html = renderToStaticMarkup(
      <ApprovalCard approval={approval("first")} onRespond={async () => undefined} />,
    );
    expect(html).toContain('data-approval-id="first"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-label="Input needed: Run bun test"');
  });
});
