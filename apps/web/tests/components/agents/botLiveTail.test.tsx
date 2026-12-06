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

const tailProps = (): TailProps => ({
  crewRow: null,
  crew: {
    members: [],
    otherAsks: [],
    respondOther: async () => undefined,
    respond: async () => undefined,
  },
  returnFocusId: "composer",
  onOpenWorker: () => undefined,
});

const mount = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const next = client.createRoot(host);
  root = next;
  return next;
};

describe("BotLiveTail", () => {
  test("holds no Lead line, Lead slot or workers line of its own", async () => {
    const next = await mount();
    await act(async () => next.render(<tail.BotLiveTail {...tailProps()} />));

    expect(
      document.querySelector("[data-bot-lead], [data-lead-slot], [data-crew-workers]"),
    ).toBeNull();
    expect(document.querySelector("[data-bot-tail]")).toBeNull();
    expect(document.querySelector(`[${QUIET_END}]`)).not.toBeNull();
  });

  test("ends the conversation with the live crew row it is given", async () => {
    const next = await mount();
    await act(async () =>
      next.render(<tail.BotLiveTail {...tailProps()} crewRow={<div data-crew-row="live" />} />),
    );

    expect(document.querySelector("[data-bot-tail] [data-crew-row='live']")).not.toBeNull();
    expect(document.querySelector(`[${QUIET_END}]`)).toBeNull();
  });
});

/** The crew row's hold, as the conversation wires it. */
function Held({ waiting, busy }: { readonly waiting: boolean; readonly busy: boolean }) {
  return <p data-held={tail.useCrewRowHeld(waiting, busy) ? "" : undefined} />;
}

const renderHeld = async (waiting: boolean, busy: boolean) => {
  const next = root ?? (await mount());
  await act(async () => next.render(<Held waiting={waiting} busy={busy} />));
  return document.querySelector("[data-held]") !== null;
};

describe("useCrewRowHeld", () => {
  test("keeps the face on the crew row when the Lead stops waiting with nothing else to show", async () => {
    await renderHeld(true, false);

    expect(await renderHeld(false, false)).toBe(true);
  });

  test("lets the Lead's next work row take the face at once", async () => {
    await renderHeld(true, false);
    await renderHeld(false, false);

    expect(await renderHeld(false, true)).toBe(false);
  });

  test("lets go once the Lead stays quiet for the settle time", async () => {
    await renderHeld(true, false);
    await renderHeld(false, false);
    await act(() => Bun.sleep(QUIET_SETTLE_MS + 50));

    expect(document.querySelector("[data-held]")).toBeNull();
  });

  test("never holds when the Lead was not waiting", async () => {
    expect(await renderHeld(false, false)).toBe(false);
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
