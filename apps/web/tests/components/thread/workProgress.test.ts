import { describe, expect, it, test } from "bun:test";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { codeTarget } from "../../../src/components/ui/CodePill.tsx";
import { rollTokens } from "../../../src/components/ui/RollingText.tsx";
import {
  resolveLiveStepSummary,
  workRowLive,
} from "../../../src/components/thread/WorkProgress.tsx";

const makeTurn = (overrides: Partial<ThreadTurn> = {}): ThreadTurn => ({
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "hi",
  assistantMessage: "",
  thinkingText: "",
  status: "running",
  startedAt: "2026-11-27T00:00:00.000Z",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-sonnet-4-6",
  },
  activities: [],
  approvals: [],
  ...overrides,
});

const makeActivity = (status: ActivityItem["status"]): ActivityItem => ({
  id: ActivityId.make("act-1"),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "command",
  label: "Ran command",
  activeLabel: "Running command",
  status,
  startedAt: "2026-11-27T00:00:01.000Z",
});

describe("resolveLiveStepSummary", () => {
  it("prioritizes pending approvals, then running tools, then latest completed tool", () => {
    expect(resolveLiveStepSummary(makeTurn({ status: "completed" }))).toBeNull();
    expect(resolveLiveStepSummary(makeTurn())).toBeNull();
    expect(resolveLiveStepSummary(makeTurn({ activities: [makeActivity("running")] }))).toBe(
      "Running command",
    );
    expect(resolveLiveStepSummary(makeTurn({ activities: [makeActivity("completed")] }))).toBe(
      "Ran command",
    );
    expect(
      resolveLiveStepSummary(
        makeTurn({
          activities: [makeActivity("running")],
          approvals: [
            {
              id: ApprovalId.make("app-1"),
              turnId: TurnId.make("turn-1"),
              threadId: ThreadId.make("thread-1"),
              kind: "permission",
              title: "Run git push",
              status: "pending",
              options: [],
              createdAt: "2026-11-27T00:00:02.000Z",
            },
          ],
        }),
      ),
    ).toBe("Waiting on you · Run git push");
  });
});

describe("rollTokens", () => {
  test("keys digits by their distance from the end so the seconds digit keeps its key", () => {
    expect(rollTokens("9s").map((token) => token.key)).toEqual(["d1", "c0s"]);
    expect(rollTokens("10s").map((token) => token.key)).toEqual(["d2", "d1", "c0s"]);
    expect(
      rollTokens("1m 05s")
        .filter((token) => token.digit)
        .map((token) => token.char),
    ).toEqual(["1", "0", "5"]);
  });
});

describe("workRowLive", () => {
  test("is the live edge before the reply's first words", () => {
    expect(workRowLive(makeTurn())).toBe(true);
  });

  test("hands the live edge to the reply while it streams", () => {
    expect(workRowLive(makeTurn({ assistantMessage: "Found it." }))).toBe(false);
  });

  test("takes the live edge back while a tool runs after the reply started", () => {
    expect(
      workRowLive(
        makeTurn({ assistantMessage: "Found it.", activities: [makeActivity("running")] }),
      ),
    ).toBe(true);
  });

  test("is never live once the turn settles", () => {
    expect(workRowLive(makeTurn({ status: "completed" }))).toBe(false);
  });
});

describe("codeTarget", () => {
  test("frames a path or a quoted query", () => {
    expect(codeTarget("Reading src/billing/charges.ts")).toEqual({
      verb: "Reading",
      target: "src/billing/charges.ts",
    });
    expect(codeTarget('Searched "idempotency"')).toEqual({
      verb: "Searched",
      target: '"idempotency"',
    });
  });

  test("leaves prose targets plain", () => {
    expect(codeTarget("Writing the reply")).toBeNull();
    expect(codeTarget("Read a file")).toBeNull();
    expect(codeTarget("Running bun test")).toBeNull();
  });
});
