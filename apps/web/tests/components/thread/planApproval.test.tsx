import { describe, expect, test } from "bun:test";
import type { PendingApproval } from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { PermissionBody } from "../../../src/components/thread/PermissionBody.tsx";

const render = (overrides: Partial<PendingApproval>) =>
  renderToStaticMarkup(
    <PermissionBody
      approval={{
        id: ApprovalId.make("plan"),
        threadId: ThreadId.make("thread-1"),
        turnId: TurnId.make("turn-1"),
        kind: "permission",
        title: "Approve plan",
        options: [
          { id: "allow", label: "Allow" },
          { id: "deny", label: "Deny" },
        ],
        status: "pending",
        createdAt: "2026-12-20T10:00:00.000Z",
        ...overrides,
      }}
      label="Input needed: Approve plan"
      tracked
      returnFocusId="composer"
      onRespond={async () => undefined}
    />,
  );

const WIDE = "- Split the parser across 3 workers";

describe("plan approvals", () => {
  test("stop at an editable checkpoint when the plan is wide", () => {
    const html = render({ description: WIDE });
    expect(html).toContain("data-plan-checkpoint");
    expect(html).toContain('data-approval-id="plan"');
    expect(html).toContain("3 workers");
  });

  test("stay a plain request when small, cut short, or not a plan", () => {
    for (const overrides of [
      { description: "- Rename one file" },
      { description: `${WIDE} and…` },
      { description: WIDE, title: "Delegate worker" },
    ]) {
      expect(render(overrides)).not.toContain("data-plan-checkpoint");
    }
  });
});
