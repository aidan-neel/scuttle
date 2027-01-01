import { describe, expect, test } from "bun:test";
import type { PendingApproval } from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { PermissionBody } from "../../../src/components/thread/PermissionBody.tsx";
import { checkpointPlan } from "../../../src/components/thread/PlanApprovalBody.tsx";

const WIDE = "## Split the parser\n\n- Run it across 3 workers";

const planApproval = (overrides: Partial<PendingApproval> = {}): PendingApproval => ({
  id: ApprovalId.make("plan"),
  threadId: ThreadId.make("thread-1"),
  turnId: TurnId.make("turn-1"),
  kind: "permission",
  title: "Approve plan",
  description: WIDE,
  options: [
    { id: "allow", label: "Allow" },
    { id: "deny", label: "Deny" },
  ],
  status: "pending",
  createdAt: "2026-12-20T10:00:00.000Z",
  ...overrides,
});

describe("plan approvals", () => {
  test("open at an editable checkpoint in Plan Mode, however small the plan", () => {
    expect(checkpointPlan(planApproval(), "plan")?.scope.workers).toBe(3);
    expect(checkpointPlan(planApproval({ description: "- Rename a file" }), "plan")).not.toBeNull();
  });

  test("stay a plain request outside Plan Mode, however wide the plan", () => {
    expect(checkpointPlan(planApproval(), "default")).toBeNull();

    const html = renderToStaticMarkup(
      <PermissionBody
        approval={planApproval()}
        label="Input needed: Approve plan"
        tracked
        returnFocusId="composer"
        onRespond={async () => undefined}
      />,
    );
    expect(html).not.toContain("data-plan-checkpoint");
    expect(html).toContain("Allow");
    expect(html).not.toContain("##");
  });

  test("never send back a plan cut short or something that is not a plan", () => {
    expect(checkpointPlan(planApproval({ description: `${WIDE} and…` }), "plan")).toBeNull();
    expect(checkpointPlan(planApproval({ title: "Delegate worker" }), "plan")).toBeNull();
  });
});
