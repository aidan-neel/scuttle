import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as motion from "motion/react";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { ENTER_ARM_MS } from "../../../src/components/thread/approvalOptions.ts";

type ClientModule = typeof import("react-dom/client");
type CardModule = typeof import("../../../src/components/thread/ApprovalCard.tsx");

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const CARD = "[data-permission-card]";

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let cardModule: CardModule;
let root: Root | null = null;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  cardModule = await import("../../../src/components/thread/ApprovalCard.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const approval: PendingApproval = {
  id: ApprovalId.make("push"),
  threadId: ThreadId.make("thread-1"),
  turnId: TurnId.make("turn-1"),
  kind: "permission",
  title: "Run git push",
  command: "git push origin feat/approvals",
  options: [
    { id: "accept", label: "Approve once" },
    { id: "acceptForSession", label: "Approve for session" },
    { id: "decline", label: "Decline" },
  ],
  status: "pending",
  createdAt: "2026-12-07T00:00:00.000Z",
};

const mount = async () => {
  const answers: Array<RespondApprovalInput> = [];
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <motion.AnimatePresence initial={false}>
        <cardModule.ApprovalCard
          approval={approval}
          returnFocusId="composer"
          onRespond={async (input) => {
            answers.push(input);
          }}
        />
      </motion.AnimatePresence>,
    ),
  );
  const card = document.querySelector<HTMLElement>(CARD);
  if (card === null) throw new Error("The permission card did not render.");

  return { card, answers };
};

const pressOn = (target: Element, key: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
    );
  });

const button = (label: string) => {
  const match = [...document.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === label,
  );
  if (match === undefined) throw new Error(`No ${label} button rendered.`);
  return match;
};

describe("permission card keys", () => {
  test("Enter on the focused card approves once, never for the session", async () => {
    const { card, answers } = await mount();
    card.focus();
    await Bun.sleep(ENTER_ARM_MS + 50);

    await pressOn(card, "Enter");

    expect(answers).toEqual([{ optionId: "accept" }]);
  });

  test("Enter just after focus lands on the card answers nothing", async () => {
    const { card, answers } = await mount();
    card.focus();

    await pressOn(card, "Enter");

    expect(answers).toEqual([]);
  });

  test("Enter in the command preview approves once too", async () => {
    const { answers } = await mount();
    const preview = document.querySelector('pre[aria-label="Command"]');
    if (preview === null) throw new Error("The command preview did not render.");

    await pressOn(preview, "Enter");

    expect(answers).toEqual([{ optionId: "accept" }]);
  });

  test("Escape anywhere in the card declines, even from the approve button", async () => {
    const { answers } = await mount();

    await pressOn(button("Approve once"), "Escape");

    expect(answers).toEqual([{ optionId: "decline" }]);
  });

  test("Enter on a focused button is left to that button", async () => {
    const { answers } = await mount();

    await pressOn(button("Decline"), "Enter");

    expect(answers).toEqual([]);
  });

  test("Enter on a link whose href the desktop shell hid is left to that link", async () => {
    const { card, answers } = await mount();
    const link = document.createElement("a");
    link.dataset.scuttleHref = "https://example.com";
    link.tabIndex = 0;
    card.append(link);

    await pressOn(link, "Enter");

    expect(answers).toEqual([]);
  });

  test("a chord or a key the card doesn't own passes through to the page", async () => {
    const { card, answers } = await mount();
    const passed: Array<string> = [];
    const listen = (event: KeyboardEvent) => {
      if (!event.defaultPrevented) passed.push(event.key);
    };
    document.addEventListener("keydown", listen);

    await pressOn(card, "Enter", { metaKey: true });
    await pressOn(card, "b");

    document.removeEventListener("keydown", listen);
    expect(answers).toEqual([]);
    expect(passed).toEqual(["Enter", "b"]);
  });

  test("Escape the card answers never reaches the page's own Escape handlers", async () => {
    const { card } = await mount();
    let reached = false;
    const listen = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) reached = true;
    };
    document.addEventListener("keydown", listen);

    await pressOn(card, "Escape");
    document.removeEventListener("keydown", listen);

    expect(reached).toBe(false);
  });

  test("names each key on the button it picks and in a legend kept out of the a11y tree", async () => {
    const { card } = await mount();
    const legend = card.querySelector("p[aria-hidden]");

    expect(button("Approve once").getAttribute("aria-keyshortcuts")).toBe("Enter");
    expect(button("Decline").getAttribute("aria-keyshortcuts")).toBe("Escape");
    expect(button("Approve for session").hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(legend?.textContent).toBe("↵Approve once·EscDecline");
  });
});
