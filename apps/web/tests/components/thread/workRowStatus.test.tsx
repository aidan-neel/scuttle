import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import "../../support/happyDomAnimationCancel.ts";
import { makeTurn as fixtureTurn } from "../../support/workspaceFixtures.ts";

let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let work: typeof import("../../../src/components/thread/WorkProgress.tsx");
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  work = await import("../../../src/components/thread/WorkProgress.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const makeTurn = (overrides: Partial<ThreadTurn>): ThreadTurn =>
  fixtureTurn("thread-1", "turn-1", { startedAt: ago(12_500), ...overrides });

const step = (status: ActivityItem["status"], id: string = status): ActivityItem => ({
  id: ActivityId.make(`act-${id}`),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "file",
  label: "Read src/webhooks/stripe.ts",
  activeLabel: "Reading src/billing/charges.ts",
  status,
  startedAt: ago(5_000),
});

const render = async (turn: ThreadTurn) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<work.WorkProgress turn={turn} />));
  return host.querySelector<HTMLButtonElement>("[data-work-row] button");
};

describe("the turn status row", () => {
  test.each([
    ["running", "Working for"],
    ["completed", "Worked for"],
    ["interrupted", "Stopped after"],
  ] as const)("a %s row reads only its duration, whatever the turn did", async (status, lead) => {
    const failed = { ...step("failed", "broken"), kind: "error", label: "Ran bun test" } as const;
    const compacted = { ...step("completed", "compacted"), kind: "compaction" } as const;
    const button = await render(
      makeTurn({
        status,
        durationMs: 75_000,
        costUsd: 0.42,
        thinkingText: "Weighing the cache key.",
        activities: [step("completed"), compacted, failed, step("running")],
      }),
    );
    const duration = status === "running" ? "1[23]s" : "1m 15s";

    expect(button?.textContent).toMatch(new RegExp(`^${lead} ${duration}$`));
    expect(button?.querySelector("svg.size-3")).not.toBeNull();
  });

  test("marks a failed step once the row is opened", async () => {
    const failed = { ...step("failed", "broken"), label: "Ran bun test" };
    const button = await render(
      makeTurn({
        status: "completed",
        durationMs: 75_000,
        activities: [step("completed"), failed],
      }),
    );
    expect(button?.textContent).toBe("Worked for 1m 15s");

    await act(async () => button?.click());

    const marked = [...document.querySelectorAll("ol li")].filter((row) =>
      row.textContent?.includes("Failed"),
    );
    expect(marked.map((row) => row.textContent)).toEqual(["Ran bun testFailed"]);
  });

  test("opens by itself on a failure", async () => {
    const button = await render(
      makeTurn({ activities: [step("failed")], status: "failed", error: "Exited" }),
    );
    expect(button?.getAttribute("aria-expanded")).toBe("true");
  });

  test("opens by itself when the turn waits on the reader, and stays closed if they close it", async () => {
    const button = await render(
      makeTurn({
        activities: [step("completed")],
        approvals: [
          {
            id: ApprovalId.make("a"),
            threadId: ThreadId.make("thread-1"),
            turnId: TurnId.make("turn-1"),
            kind: "permission",
            title: "Run command",
            options: [{ id: "accept", label: "Allow" }],
            status: "pending",
            createdAt: new Date().toISOString(),
          },
        ],
      }),
    );
    expect(button?.getAttribute("aria-expanded")).toBe("true");

    await act(async () => button?.click());
    expect(button?.getAttribute("aria-expanded")).toBe("false");
  });
});
