import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import { PresenceLine } from "../../../../src/components/thread/crew/PresenceLine.tsx";
import { liveClock } from "../../../../src/lib/liveClock.ts";
import type { Presence } from "../../../../src/lib/livePresence.ts";
import { liveStore } from "../../../../src/lib/liveStore.ts";

type ClientModule = typeof import("react-dom/client");

const START = Date.parse("2026-12-04T10:00:00.000Z");
const THREAD = ThreadId.make("presence-thread");

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  setSystemTime();
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async (presence: Presence, onInspect?: () => void) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(<PresenceLine presence={presence} threadId={THREAD} onInspect={onInspect} />);
  });
  return container;
};

const tool: Presence = {
  kind: "tool",
  phrase: "Check the bench rerun",
  truth: "running bun test",
  since: new Date(START).toISOString(),
  tone: "default",
  lines: 18,
  watchQuiet: true,
};

describe("PresenceLine", () => {
  test("reads phrase, elapsed time, output lines, and tool truth in one line", async () => {
    setSystemTime(START + 42_000);
    liveStore.applyEvents([
      {
        kind: "turn.delta",
        threadId: THREAD,
        turnId: TurnId.make("t"),
        channel: "assistant",
        delta: "x",
      },
    ]);
    const container = await render(tool);
    expect(container.textContent).toBe("Check the bench rerun · 42s · 18 lines · running bun test");
    expect(container.querySelector("button")).toBeNull();
    expect(liveClock.running()).toBe(true);
  });

  test("a watched step with no sign of life for 45s says so and offers Inspect", async () => {
    setSystemTime(START);
    liveStore.applyEvents([
      {
        kind: "turn.delta",
        threadId: THREAD,
        turnId: TurnId.make("t"),
        channel: "assistant",
        delta: "x",
      },
    ]);
    setSystemTime(START + 52_000);
    const onInspect = mock(() => undefined);
    const container = await render(tool, onInspect);
    expect(container.textContent).toContain("quiet 52s");
    await act(async () => container.querySelector("button")?.click());
    expect(onInspect).toHaveBeenCalledTimes(1);
  });

  test("a settled line schedules no clock and stops it when unmounted", async () => {
    const container = await render({
      kind: "settled",
      phrase: "Done · 3 workers finished",
      detail: "worked for 6m 40s",
      since: null,
      tone: "default",
      watchQuiet: false,
    });
    expect(container.textContent).toBe("Done · 3 workers finished · worked for 6m 40s");
    expect(liveClock.running()).toBe(false);
  });
});
