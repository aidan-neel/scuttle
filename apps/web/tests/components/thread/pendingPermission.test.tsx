import { describe, expect, it } from "bun:test";
import type { PendingApproval, ThreadTurn } from "@scuttle/contracts";
import { ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalCard } from "../../../src/components/thread/ApprovalCard.tsx";
import {
  findPendingInput,
  findPendingPermissionId,
} from "../../../src/components/thread/pendingInput.ts";
import { ScrollPill } from "../../../src/components/thread/ScrollToEndButton.tsx";
import { isMostlyInView } from "../../../src/components/thread/usePendingPermission.ts";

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

  it("ignores a permission left on an older turn once a newer turn exists", () => {
    expect(
      findPendingPermissionId([
        turn([approval("stale")]),
        turn([], { id: TurnId.make("turn-2"), status: "completed" }),
      ]),
    ).toBeNull();
  });
});

describe("findPendingInput", () => {
  it("reports a permission and a question that wait at the same time", () => {
    const turns = [turn([approval("card"), approval("ask", { kind: "question" })])];
    expect(findPendingInput(turns)).toEqual({
      permissionId: ApprovalId.make("card"),
      questionId: ApprovalId.make("ask"),
    });
  });

  it("reports nothing once every request is answered", () => {
    const turns = [turn([approval("card", { status: "resolved" })])];
    expect(findPendingInput(turns)).toEqual({ permissionId: null, questionId: null });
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
  const render = (visible: boolean, outOfView: boolean) =>
    renderToStaticMarkup(
      <ScrollPill
        visible={visible}
        onClick={() => undefined}
        permission={{ outOfView, reveal: () => undefined }}
      />,
    );

  it("asks for input in place of scrolling to the end, even when already at the end", () => {
    const html = render(false, true);
    expect(html).toContain("Input needed</span></span></button>");
    expect(html).not.toContain("Scroll to end");
  });

  it("returns to Scroll to end once the card is visible", () => {
    const html = render(true, false);
    expect(html).toContain("Scroll to end");
    expect(html).not.toContain("Input needed");
  });

  it("stays out of the way when the reader is at the end and nothing is waiting", () => {
    const html = render(false, false);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Input needed");
    expect(html).not.toContain("data-scroll-pill-clearance");
  });

  it.each([
    ["Scroll to end", true, false],
    ["Input needed", false, true],
  ] as const)(
    "%s fades the transcript out under and above the pill without taking clicks",
    (_label, visible, outOfView) => {
      const band = /<div[^>]*data-scroll-pill-clearance[^>]*>/.exec(render(visible, outOfView));
      if (band === null) throw new Error("The pill rendered without its clearance band.");

      expect(band[0]).toContain('aria-hidden="true"');
      expect(band[0]).toContain("pointer-events-none");
      expect(band[0]).toContain("from-canvas");
      expect(band[0]).toContain("h-24");
    },
  );
});

describe("permission card", () => {
  it("can take focus and names what it asks for", () => {
    const html = renderToStaticMarkup(
      <ApprovalCard
        approval={approval("first")}
        returnFocusId="composer"
        onRespond={async () => undefined}
      />,
    );
    expect(html).toContain('data-approval-id="first"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-label="Input needed: Run bun test"');
  });

  it.each(["Approve plan", "Approve ExitPlanMode"])(
    "renders the Markdown for %s and uses the plan title",
    (title) => {
      const html = renderToStaticMarkup(
        <ApprovalCard
          approval={approval("plan", {
            title,
            description: "# Search\n\n## Verify\n\n- Run `bun test`.\n\n<script>alert(1)</script>",
          })}
          returnFocusId="composer"
          onRespond={async () => undefined}
        />,
      );

      expect(html).toContain('aria-label="Input needed: Approve plan"');
      expect(html).not.toContain("ExitPlanMode");
      expect(html).toMatch(/<h3[^>]*>Search<\/h3>/);
      expect(html).not.toContain("# Search");
      expect(html).toMatch(/<h4[^>]*>Verify<\/h4>/);
      expect(html).not.toContain("## Verify");
      expect(html).toMatch(/<li[^>]*><span>Run <code[^>]*>bun test<\/code>\./);
      expect(html).not.toContain("<script>");
    },
  );

  it("keeps a multi-line description on separate lines", () => {
    const html = renderToStaticMarkup(
      <ApprovalCard
        approval={approval("delegate", {
          title: "Delegate worker: Fix login redirect",
          description: "Role: small · new worktree from main\nBrief: Stop the redirect loop.",
        })}
        returnFocusId="composer"
        onRespond={async () => undefined}
      />,
    );
    expect(html).toContain("Delegate worker: Fix login redirect");
    expect(html).toMatch(
      /<p class="whitespace-pre-line[^"]*">Role: small · new worktree from main\nBrief: Stop the redirect loop\.<\/p>/,
    );
  });
});
