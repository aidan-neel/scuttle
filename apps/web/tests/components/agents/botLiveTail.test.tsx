import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ComponentProps } from "react";
import type { Root } from "react-dom/client";
import { QUIET_END } from "../../../src/components/thread/endRoom.ts";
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
let measured: typeof import("../../../src/lib/useMeasuredHeight.ts");
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  tail = await import("../../../src/components/agents/BotLiveTail.tsx");
  measured = await import("../../../src/lib/useMeasuredHeight.ts");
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
  crewStopped: false,
  crew: {
    scope: "live",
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
  test("holds no Lead line or workers line of its own", async () => {
    const next = await mount();
    await act(async () => next.render(<tail.BotLiveTail {...tailProps()} />));

    expect(document.querySelector("[data-bot-lead], [data-crew-workers]")).toBeNull();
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

  test("lets the crew row leave whole and goes quiet once no worker is active", async () => {
    const next = await mount();
    const row = <div data-crew-row="live" />;
    await act(async () => next.render(<tail.BotLiveTail {...tailProps()} crewRow={row} />));
    await act(async () => next.render(<tail.BotLiveTail {...tailProps()} />));

    expect(document.querySelector("[data-crew-row]")).toBeNull();
    expect(document.querySelector("[data-bot-tail]")).toBeNull();
    expect(document.querySelector(`[${QUIET_END}]`)).not.toBeNull();
  });
});

describe("BotLiveTail end room", () => {
  const roomHeldAsRowLeaves = async (crewStopped: boolean) => {
    let held = 0;
    const holdEnd = () => {
      held += 1;
      return () => undefined;
    };
    const next = await mount();
    const render = (props: Partial<TailProps>) =>
      act(async () =>
        next.render(
          <measured.HoldEndContext value={holdEnd}>
            <tail.BotLiveTail {...tailProps()} {...props} />
          </measured.HoldEndContext>,
        ),
      );
    await render({ crewRow: <div data-crew-row="live" /> });
    await render({ crewStopped });
    return held;
  };

  test("keeps the row's room for the wake-up turn when its last worker finishes", async () => {
    expect(await roomHeldAsRowLeaves(false)).toBe(1);
  });

  test("keeps no room when its last worker was stopped, as no turn follows", async () => {
    expect(await roomHeldAsRowLeaves(true)).toBe(0);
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
    expect(await renderLine(true)).toMatch(/Thinking, \ds/);
  });

  test("drops the elapsed time where another clock already counts the wait", async () => {
    expect(await renderLine(false)).toBe("Thinking");
  });
});
