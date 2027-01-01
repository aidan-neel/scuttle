import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ActivityId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import "../../support/happyDomAnimationCancel.ts";
import { splitTurnError } from "../../../src/components/thread/TurnFailure.tsx";

type ClientModule = typeof import("react-dom/client");
type TurnModule = typeof import("../../../src/components/thread/ThreadTurnView.tsx");
type LeadModule = typeof import("../../../src/components/agents/leadIdentity.ts");

let client: ClientModule;
let motion: typeof import("motion/react");
let turnView: TurnModule;
let lead: LeadModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  turnView = await import("../../../src/components/thread/ThreadTurnView.tsx");
  lead = await import("../../../src/components/agents/leadIdentity.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  Reflect.deleteProperty(navigator, "clipboard");
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const AT = "2026-12-13T01:40:00.000Z";
const AUTH = "Authentication required: provider authentication required";
const CMD =
  'The argument \'args[3]\' contains a cmd.exe special character and cannot be safely passed to a .bat/.cmd file. Received "reasoning_effort=\\"high\\""';
const STACK = [
  "Process exited with code 1",
  "",
  'error: relation "users" does not exist',
  "    at Connection.parseE (pg/lib/connection.js:614:13)",
].join("\n");

const step = (id: string, status: ActivityItem["status"]): ActivityItem => ({
  id: ActivityId.make(id),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "command",
  label: `Ran step ${id}`,
  activeLabel: `Running step ${id}`,
  status,
  startedAt: AT,
  durationMs: 2_000,
});

const failedTurn = (overrides: Partial<ThreadTurn> = {}): ThreadTurn => ({
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "hello",
  assistantMessage: "",
  thinkingText: "",
  modelSelection: {
    providerId: ProviderId.make("codex"),
    providerKind: "codex",
    model: "gpt-6.2-sol",
  },
  activities: [],
  approvals: [],
  status: "failed",
  startedAt: AT,
  durationMs: 2_000,
  error: AUTH,
  ...overrides,
});

const render = async (turn: ThreadTurn, options: { readonly bot?: boolean } = {}) => {
  if (root === null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const view = (
    <turnView.ThreadTurnView
      turn={turn}
      eager
      returnFocusId="composer"
      onRespondApproval={async () => undefined}
    />
  );
  const identity = { name: "Pip", avatar: deriveBotAvatar("pip"), face: null };
  const next = root;
  await act(async () =>
    next.render(
      options.bot === true ? (
        <lead.LeadIdentityContext value={identity}>{view}</lead.LeadIdentityContext>
      ) : (
        view
      ),
    ),
  );
};

const card = () => document.querySelector<HTMLElement>("[data-turn-failure]");
const headButton = () => card()?.querySelector<HTMLButtonElement>("[data-work-head] button");

describe("splitTurnError", () => {
  test("keeps a one-line error whole as the summary", () => {
    expect(splitTurnError(`  ${AUTH}  `)).toEqual({ summary: AUTH, detail: "" });
  });

  test("splits a multi-line error into a summary and indented detail", () => {
    expect(splitTurnError(STACK)).toEqual({
      summary: "Process exited with code 1",
      detail:
        'error: relation "users" does not exist\n    at Connection.parseE (pg/lib/connection.js:614:13)',
    });
  });

  test("sends a first line too long to read as a sentence to the detail", () => {
    const dump = `{"error":"${"x".repeat(400)}"}`;

    expect(splitTurnError(dump)).toEqual({ summary: "", detail: dump });
  });
});

describe("a failed turn", () => {
  test("shows the error once when the provider repeats it as a bot reply", async () => {
    await render(failedTurn({ assistantMessage: `  ${AUTH}\n` }), { bot: true });

    expect(card()?.querySelector("[data-turn-error]")?.textContent).toBe(AUTH);
    expect(document.body.textContent?.split(AUTH)).toHaveLength(2);
  });

  test("keeps a partial reply that differs from the error", async () => {
    const reply = "I checked both conversions.";
    await render(failedTurn({ assistantMessage: reply }), { bot: true });

    expect(document.body.textContent).toContain(reply);
    expect(card()?.querySelector("[data-turn-error]")?.textContent).toBe(AUTH);
  });

  test("shows one card with the status, the message and no separate error box", async () => {
    await render(failedTurn());

    expect(document.querySelectorAll("[data-turn-failure]")).toHaveLength(1);
    expect(headButton()?.textContent).toBe("Failed after 2s");
    expect(headButton()?.disabled).toBe(true);
    expect(card()?.querySelector("[data-turn-error]")?.textContent).toBe(AUTH);
    expect(card()?.querySelector("[data-turn-error-detail]")).toBeNull();
    expect(document.body.textContent?.split(AUTH)).toHaveLength(2);
  });

  test("hangs the card in the bot reply column", async () => {
    await render(failedTurn({ error: CMD }), { bot: true });

    expect(card()?.className).toContain("ml-9");
    expect(card()?.className).not.toContain("justify-center");
    expect(card()?.querySelector("[data-turn-error]")?.textContent).toBe(CMD);
  });

  test("starts at the thread column's edge outside a bot conversation", async () => {
    await render(failedTurn());

    expect(card()?.className).not.toContain("ml-9");
    expect(card()?.firstElementChild?.className).not.toContain("justify-center");
  });

  test("puts the lines after the first in a bounded, focusable detail block", async () => {
    await render(failedTurn({ error: STACK }));
    const detail = card()?.querySelector<HTMLElement>("[data-turn-error-detail]");

    expect(card()?.querySelector("[data-turn-error] p")?.textContent).toBe(
      "Process exited with code 1",
    );
    expect(detail?.tagName).toBe("PRE");
    expect(detail?.textContent).toContain("    at Connection.parseE");
    expect(detail?.className).toContain("max-h-48");
    expect(detail?.className).toContain("overflow-auto");
    expect(detail?.className).toContain("wrap-anywhere");
    expect(detail?.tabIndex).toBe(0);
    expect(detail?.getAttribute("aria-label")).toBe("Error details");
  });

  test("shows the steps it ran inside the card, and folds them on a click", async () => {
    await render(failedTurn({ activities: [step("a", "completed"), step("b", "failed")] }));
    const toggle = headButton();

    expect(toggle?.disabled).toBe(false);
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(card()?.querySelectorAll("[data-work-steps] li")).toHaveLength(2);

    await act(async () => toggle?.click());

    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(card()?.querySelector("[data-turn-error]")?.textContent).toBe(AUTH);
  });

  test("copies the whole error, detail included", async () => {
    const copied: Array<string> = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => void copied.push(text) },
      configurable: true,
    });
    await render(failedTurn({ error: STACK }));
    const copy = card()?.querySelector<HTMLButtonElement>('button[aria-label="Copy error"]');

    await act(async () => copy?.click());

    expect(copied).toEqual([STACK]);
    expect(copy?.querySelector('[role="status"]')?.textContent).toBe("Copied");
  });

  test("keeps the plain red status row when a failed turn has no error text", async () => {
    await render(failedTurn({ error: "  " }));

    expect(card()).toBeNull();
    expect(document.querySelector("[data-work-head] button")?.className).toContain(
      "text-danger/80",
    );
  });
});
