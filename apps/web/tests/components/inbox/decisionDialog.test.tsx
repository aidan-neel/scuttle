import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import type { InboxEntry } from "../../../src/components/inbox/inboxModel.ts";
import { groupInboxItems } from "../../../src/components/inbox/inboxModel.ts";
import type { VerdictRequest } from "../../../src/components/inbox/runVerdict.ts";
import type { InboxVerdicts } from "../../../src/components/inbox/useInboxVerdicts.ts";
import {
  asksOf,
  askingThread,
  failedThread,
  inboxOf,
  makeAsk,
  makeInboxIssue,
  makeQuestion,
  minutesAgo,
} from "./inboxFixtures.ts";

let client: typeof import("react-dom/client");
let dialog: typeof import("../../../src/components/inbox/DecisionDialog.tsx");
let queueModule: typeof import("../../../src/components/inbox/useDecisionQueue.ts");
let jump: typeof import("../../../src/components/inbox/needsYouJump.ts");
let motion: typeof import("motion/react");
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  client = await import("react-dom/client");
  dialog = await import("../../../src/components/inbox/DecisionDialog.tsx");
  queueModule = await import("../../../src/components/inbox/useDecisionQueue.ts");
  jump = await import("../../../src/components/inbox/needsYouJump.ts");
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

const SAFE = makeAsk("safe", "bun install", { createdAt: minutesAgo(30) });
const RISKY = makeAsk("risky", "rm -rf dist", { createdAt: minutesAgo(20) });
const REQUESTS = groupInboxItems(
  inboxOf({
    threads: [askingThread(SAFE), askingThread(RISKY), failedThread("broken", "Exited")],
    asks: asksOf(SAFE, RISKY),
  }),
);

type Given = readonly [id: string, request: VerdictRequest | { readonly kind: "snooze" }];

const mount = async (initial: ReadonlyArray<InboxEntry> = REQUESTS) => {
  const given: Given[] = [];
  const opened: string[] = [];
  let load: (next: ReadonlyArray<InboxEntry>) => void = () => {};

  function Harness() {
    const [entries, setEntries] = useState(initial);
    load = setEntries;
    const queue = queueModule.useDecisionQueue(entries);
    jump.useNeedsYouJump(queue.openNext);
    const leave = (entry: InboxEntry) =>
      setEntries((current) => current.filter(({ id }) => id !== entry.id));
    const verdicts: InboxVerdicts = {
      busy: new Set(),
      errors: {},
      notice: null,
      isSettled: () => false,
      give: async (entry, request) => {
        given.push([entry.id, request]);
        leave(entry);
        return true;
      },
      snooze: (entry) => {
        given.push([entry.id, { kind: "snooze" }]);
        leave(entry);
      },
      undo: () => {},
    };
    return (
      <dialog.DecisionDialog
        queue={queue}
        total={entries.length}
        agents={[]}
        parents={new Map()}
        verdicts={verdicts}
        onOpen={(entry) => opened.push(entry.id)}
      />
    );
  }

  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Harness />));
  await requestJump();
  return { given, opened, reload: (next: typeof initial) => act(async () => load(next)) };
};

const requestJump = () => act(async () => jump.requestNeedsYouJump());
const panel = () => document.querySelector<HTMLElement>("[data-decision]");
const shown = () => panel()?.dataset["decision"] ?? null;

const press = (key: string, init: KeyboardEventInit = {}, target: Element | null = panel()) =>
  act(async () => {
    target?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
    );
  });

const settle = () =>
  act(async () => new Promise((resolve) => setTimeout(resolve, dialog.VERDICT_ARM_MS + 20)));

const button = (label: string) => {
  const found = [...(panel()?.querySelectorAll("button") ?? [])].find((candidate) =>
    (candidate.getAttribute("aria-label") ?? candidate.textContent ?? "").startsWith(label),
  );
  if (found === undefined) throw new Error(`No ${label} button.`);
  return found;
};

const click = (label: string) => act(async () => button(label).click());

describe("DecisionDialog", () => {
  test("J and K walk the queue and stop at its ends", async () => {
    await mount();
    expect(shown()).toBe("ask:safe");
    expect(panel()?.textContent).toContain("1 of 3");

    await press("k");
    expect(shown()).toBe("ask:safe");
    await press("j");
    expect(shown()).toBe("ask:risky");
    await press("j");
    await press("j");
    expect(shown()).toBe("failed:broken");
  });

  test("the keys work from the moment it opens and after each step", async () => {
    await mount();
    expect(document.activeElement).toBe(panel());

    await press("j", {}, document.activeElement);
    expect(shown()).toBe("ask:risky");
    expect(document.activeElement).toBe(panel());
    await press("j", {}, document.activeElement);
    expect(shown()).toBe("failed:broken");
  });

  test("a verdict opens the next decision, and the last one closes the dialog", async () => {
    const { given } = await mount();
    await click("Allow");
    expect(given).toEqual([["ask:safe", { kind: "approve" }]]);
    expect(shown()).toBe("ask:risky");

    await settle();
    await click("Deny");
    await settle();
    await click("Dismiss");
    expect(given.slice(1)).toEqual([
      ["ask:risky", { kind: "reject" }],
      ["failed:broken", { kind: "reject" }],
    ]);
    await settle();
    expect(shown()).toBeNull();
  });

  test("a second press right after a verdict cannot settle the one that slid in", async () => {
    const { given } = await mount();
    await press("a");
    await press("x");
    expect(button("Deny").hasAttribute("disabled")).toBe(true);
    expect(given).toHaveLength(1);

    await settle();
    await press("x");
    expect(given[1]).toEqual(["ask:risky", { kind: "reject" }]);
  });

  test("a high-risk command shows in full, names its risk and asks twice", async () => {
    const { given } = await mount();
    await press("j");
    expect(document.querySelector("[data-decision-command]")?.textContent).toBe("rm -rf dist");
    expect(panel()?.textContent).toContain("High risk");

    await click("Allow");
    expect(given).toEqual([]);
    await click("Allow anyway");
    expect(given).toEqual([["ask:risky", { kind: "approve" }]]);
  });

  test("R retries a failure, H snoozes, and chords stay with the app", async () => {
    const { given } = await mount();
    await press("r");
    await press("a", { ctrlKey: true });
    expect(given).toEqual([]);
    await press("h");
    await settle();
    await press("j");
    await press("r");
    expect(given).toEqual([
      ["ask:safe", { kind: "snooze" }],
      ["failed:broken", { kind: "retry" }],
    ]);
  });

  test("E opens a note, where verdict letters are only text", async () => {
    const { given } = await mount();
    await press("e");
    const field = panel()?.querySelector("textarea") ?? null;
    expect(document.activeElement).toBe(field);

    await press("x", {}, field);
    expect(given).toEqual([]);
    await press("Escape", {}, field);
    expect(panel()?.querySelector("textarea")).toBeNull();
    expect(shown()).toBe("ask:safe");
  });

  test("an issue renders its markdown", async () => {
    const issue = makeInboxIssue({ description: "## Context\n\n- one\n- two" });
    await mount(groupInboxItems(inboxOf({ issues: [issue] })));

    const prose = document.querySelector("[data-decision-prose]");
    expect(prose?.querySelector("h4")?.textContent).toBe("Context");
    expect(prose?.textContent).not.toContain("##");
  });

  test("Ctrl+J walks on and wraps to the first", async () => {
    await mount();
    await requestJump();
    await requestJump();
    expect(shown()).toBe("failed:broken");
    await requestJump();
    expect(shown()).toBe("ask:safe");
  });
});

describe("a question", () => {
  const ASK = makeQuestion("db");
  const entries = groupInboxItems(inboxOf({ threads: [askingThread(ASK)], asks: asksOf(ASK) }));

  test("keeps the keys when its request loads after it opened", async () => {
    const threads = [askingThread(ASK), askingThread(SAFE)];
    const { reload } = await mount(groupInboxItems(inboxOf({ threads, asks: asksOf(SAFE) })));
    await press("j");
    expect(panel()?.dataset["decisionKind"]).toBe("unread");

    await reload(groupInboxItems(inboxOf({ threads, asks: asksOf(SAFE, ASK) })));
    expect(panel()?.dataset["decisionKind"]).toBe("question");
    await press("k", {}, document.activeElement);
    expect(shown()).toBe("ask:safe");
  });

  test("sends the choice only on Send answer", async () => {
    const { given } = await mount(entries);
    expect(button("Send answer").hasAttribute("disabled")).toBe(true);

    await click("Postgres");
    expect(given).toEqual([]);
    await click("Send answer");
    expect(given).toEqual([
      [
        "ask:db",
        { kind: "answer", input: { answers: { answer: "postgres" }, optionId: "postgres" } },
      ],
    ]);
  });

  test("can be skipped", async () => {
    const { given } = await mount(entries);
    await click("Skip");
    expect(given).toEqual([["ask:db", { kind: "reject" }]]);
  });
});
