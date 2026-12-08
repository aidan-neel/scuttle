import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { PendingApproval, ThreadTurn } from "@scuttle/contracts";
import { ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import type { Root } from "react-dom/client";
import "../../support/happyDomAnimationCancel.ts";
import { ThreadTurnView } from "../../../src/components/thread/ThreadTurnView.tsx";

type ClientModule = typeof import("react-dom/client");

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  MotionGlobalConfig.skipAnimations = true;
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const makeTurn = (overrides: Partial<ThreadTurn> = {}): ThreadTurn => ({
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "hi",
  assistantMessage: "",
  thinkingText: "",
  status: "running",
  startedAt: new Date(Date.now() - 42_000).toISOString(),
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  activities: [],
  approvals: [],
  ...overrides,
});

const pending = (kind: PendingApproval["kind"]): PendingApproval => ({
  id: ApprovalId.make("approval-1"),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind,
  title: "Run git push",
  status: "pending",
  options: [],
  createdAt: "2026-12-08T00:00:00.000Z",
});

const render = async (turn: ThreadTurn, awaitingSecret = false, followed = false) => {
  if (root === null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const next = root;
  await act(async () =>
    next.render(
      <ThreadTurnView
        turn={turn}
        returnFocusId="composer"
        awaitingSecret={awaitingSecret}
        followed={followed}
        onRespondApproval={async () => undefined}
      />,
    ),
  );
};

const skeleton = () => document.querySelector("[data-active-skeleton]");

describe("a turn's active skeleton", () => {
  test("shows before the reply's first words while the turn runs", async () => {
    await render(makeTurn());

    expect(skeleton()?.getAttribute("aria-hidden")).toBe("true");
    expect(skeleton()?.children.length).toBe(2);
  });

  test("follows the partial reply of a running turn", async () => {
    await render(makeTurn({ assistantMessage: "Found it." }));
    const reply = document.querySelector("[data-transcript-row]");

    expect(reply?.textContent).toBe("Found it.");
    expect(
      [...document.querySelectorAll("[data-transcript-row], [data-active-skeleton]")].at(-1),
    ).toBe(skeleton() ?? undefined);
    expect(skeleton()).not.toBeNull();
  });

  test("is gone from a completed turn", async () => {
    await render(makeTurn({ status: "completed", assistantMessage: "Done" }));

    expect(skeleton()).toBeNull();
  });

  test("is hidden while a running turn waits on an approval", async () => {
    await render(makeTurn({ approvals: [pending("permission")] }));

    expect(skeleton()).toBeNull();
  });

  test("is hidden while a running turn waits on a question", async () => {
    await render(makeTurn({ approvals: [pending("question")] }));

    expect(skeleton()).toBeNull();
  });

  test("is hidden while the thread waits on a secret the user has to paste", async () => {
    await render(makeTurn(), true);

    expect(skeleton()).toBeNull();
  });

  test("returns once the secret is answered and the turn is still running", async () => {
    await render(makeTurn(), true);
    await render(makeTurn(), false);

    expect(skeleton()).not.toBeNull();
  });

  test("returns once the user answers and the turn is still running", async () => {
    await render(makeTurn({ approvals: [pending("permission")] }));
    await render(makeTurn({ approvals: [{ ...pending("permission"), status: "resolved" }] }));

    expect(skeleton()).not.toBeNull();
  });

  test("paints out of flow in a zero-height slot, so the turn takes no room for it", async () => {
    await render(makeTurn());
    const slot = document.querySelector("article")?.lastElementChild;

    expect(slot?.className.split(" ")).toEqual(["relative", "h-0"]);
    expect(skeleton()?.parentElement?.className).toContain("absolute");
  });

  test("leaves without giving the turn any height back as the turn settles", async () => {
    await render(makeTurn({ assistantMessage: "Found it." }));
    const article = document.querySelector("article");
    const running = [...(article?.children ?? [])];
    await render(makeTurn({ status: "completed", assistantMessage: "Found it." }));

    expect(skeleton()).toBeNull();
    expect([...(article?.children ?? [])]).toEqual(running);
    expect(article?.querySelector("[data-leaving]")).toBeNull();
  });

  test("stays hidden while content follows the turn, such as a live crew row", async () => {
    await render(makeTurn(), false, true);

    expect(skeleton()).toBeNull();
  });
});
