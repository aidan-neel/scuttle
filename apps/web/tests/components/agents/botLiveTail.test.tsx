import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ComponentProps } from "react";
import type { Root } from "react-dom/client";
import { QUIET_END, QUIET_SETTLE_MS } from "../../../src/components/thread/endRoom.ts";
import type { Presence } from "../../../src/lib/livePresence.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type TailModule = typeof import("../../../src/components/agents/BotLiveTail.tsx");
type PresenceLineModule = typeof import("../../../src/components/thread/crew/PresenceLine.tsx");
type TailProps = ComponentProps<TailModule["BotLiveTail"]>;

let client: ClientModule;
let motion: MotionModule;
let tail: TailModule;
let presenceLine: PresenceLineModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  tail = await import("../../../src/components/agents/BotLiveTail.tsx");
  presenceLine = await import("../../../src/components/thread/crew/PresenceLine.tsx");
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

const SINCE = new Date(Date.now() - 4_000).toISOString();

const thinking: Presence = {
  kind: "thinking",
  phrase: "Thinking",
  since: SINCE,
  tone: "default",
  watchQuiet: true,
};

const blockedOnOk: Presence = {
  kind: "blocked",
  phrase: "Waiting for your OK · Run bun test",
  since: SINCE,
  tone: "input",
  watchQuiet: false,
};

const tailProps = (overrides: Partial<TailProps>): TailProps => ({
  threadId: "thread-1",
  crew: {
    members: [],
    otherAsks: [],
    respondOther: async () => undefined,
    respond: async () => undefined,
  },
  presence: null,
  waiting: null,
  awaitingOk: false,
  leadHeld: false,
  returnFocusId: "composer",
  leadAvatar: <span data-face="" />,
  onOpenWorker: () => undefined,
  ...overrides,
});

const mount = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const next = client.createRoot(host);
  root = next;
  return next;
};

const renderTail = async (props: TailProps) => {
  const next = root ?? (await mount());
  await act(async () => next.render(<tail.BotLiveTail {...props} />));
};

/** Every box between the slot and the tail that clips or fades it while a reveal opens. */
const hidingAncestors = (slot: Element) => {
  const hiding: string[] = [];
  for (let node = slot.parentElement; node !== null; node = node.parentElement) {
    if (!(node instanceof HTMLElement) || node.hasAttribute("data-bot-tail")) break;
    if (/overflow(-[xy])?-(clip|hidden)/.test(node.className)) hiding.push(node.className);
    if (node.style.opacity !== "" || node.style.height !== "") hiding.push(node.style.cssText);
  }
  return hiding;
};

const leadText = () => document.querySelector("[data-bot-lead]")?.textContent ?? "";

describe("BotLiveTail Lead face slot", () => {
  test("the slot arriving with the Lead row is never inside a clipped or fading reveal", async () => {
    await renderTail(tailProps({}));
    await renderTail(tailProps({ presence: thinking }));

    const slot = document.querySelector("[data-lead-slot]");
    expect(slot).not.toBeNull();
    if (slot === null) return;
    expect(hidingAncestors(slot)).toEqual([]);
  });

  test("the slot leaves the tail at once when the Lead row closes, so the reply can take it", async () => {
    await renderTail(tailProps({ presence: thinking }));
    expect(document.querySelector("[data-lead-slot]")).not.toBeNull();

    await renderTail(tailProps({}));
    expect(document.querySelector("[data-lead-slot]")).toBeNull();
  });
});

describe("BotLiveTail Lead line", () => {
  test("a working Lead shows a spinner and its own clock while no workers run", async () => {
    await renderTail(tailProps({ presence: thinking }));

    expect(document.querySelector('[data-bot-lead] svg[aria-label="Working"]')).not.toBeNull();
    expect(leadText()).toMatch(/Thinking · \ds/);
  });

  test("a Lead paused on its own permission card only says it waits for your OK", async () => {
    await renderTail(tailProps({ presence: blockedOnOk, awaitingOk: true }));

    expect(leadText()).toContain("Waiting for your OK");
    expect(leadText()).not.toContain("Run bun test");
    expect(document.querySelector('[data-bot-lead] svg[aria-label="Working"]')).toBeNull();
  });
});

const waitingOnWorker = { running: [{ threadId: "worker-1", label: "REPO-1" }], asking: [] };

/** The tail as the conversation wires it, with the Lead's row held through a wake-up. */
function HeldTail(props: TailProps) {
  const leadSays = props.waiting !== null || tail.leadActivity(props.presence) !== null;
  const leadHeld = tail.useLeadRowHeld(props.waiting, leadSays);
  return <tail.BotLiveTail {...props} leadHeld={leadHeld} />;
}

const renderHeldTail = async (props: TailProps) => {
  const next = root ?? (await mount());
  await act(async () => next.render(<HeldTail {...props} />));
};

describe("BotLiveTail Lead row through a wake-up", () => {
  test("keeps the row and its face slot when the Lead stops waiting on workers", async () => {
    await renderHeldTail(tailProps({ waiting: waitingOnWorker }));
    await renderHeldTail(tailProps({}));

    expect(document.querySelector("[data-bot-lead]")).not.toBeNull();
    expect(document.querySelector("[data-lead-slot]")).not.toBeNull();
    expect(document.querySelector(`[${QUIET_END}]`)).not.toBeNull();
  });

  test("lets the Lead's next line take over the held row", async () => {
    await renderHeldTail(tailProps({ waiting: waitingOnWorker }));
    await renderHeldTail(tailProps({}));
    await renderHeldTail(tailProps({ presence: thinking }));

    expect(document.querySelectorAll("[data-bot-lead]").length).toBe(1);
    expect(leadText()).toContain("Thinking");
  });

  test("closes the held row once the Lead stays silent for the settle time", async () => {
    await renderHeldTail(tailProps({ waiting: waitingOnWorker }));
    await renderHeldTail(tailProps({}));
    await act(() => Bun.sleep(QUIET_SETTLE_MS + 50));

    expect(document.querySelector("[data-lead-slot]")).toBeNull();
  });

  test("closes at once when the Lead falls silent without having waited on workers", async () => {
    await renderHeldTail(tailProps({ presence: thinking }));
    await renderHeldTail(tailProps({}));

    expect(document.querySelector("[data-lead-slot]")).toBeNull();
  });
});

describe("PresenceLine clock", () => {
  const renderLine = async (clock: boolean) => {
    const next = root ?? (await mount());
    await act(async () =>
      next.render(<presenceLine.PresenceLine presence={thinking} threadId="t" clock={clock} />),
    );
    return document.querySelector("[data-presence]")?.textContent ?? "";
  };

  test("shows the elapsed time by default", async () => {
    expect(await renderLine(true)).toMatch(/Thinking · \ds/);
  });

  test("drops the elapsed time where another clock already counts the wait", async () => {
    expect(await renderLine(false)).toBe("Thinking");
  });
});
