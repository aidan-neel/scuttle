import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import { ThreadTab } from "../../../src/components/shell/WorkspaceTabParts.tsx";
import { liveStore } from "../../../src/lib/liveStore.ts";

type ClientModule = typeof import("react-dom/client");

const START = Date.parse("2026-12-09T10:00:00.000Z");
const THREAD = ThreadId.make("tab-timer-thread");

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
  liveStore.seed([]);
  setSystemTime();
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderTab = async (active: boolean) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(
      <ThreadTab
        title="SCUT-1"
        threadId={THREAD}
        tabKey="thread:tab-timer"
        active={active}
        cue={{ kind: "working" }}
        menu={{ rename: null, close: () => undefined, closeOthers: null, closeToRight: null }}
        onSelect={() => undefined}
        onPrefetch={() => undefined}
      >
        {null}
      </ThreadTab>,
    );
  });

  return host;
};

describe("ThreadTab elapsed timer", () => {
  test("shows the running turn's elapsed time whether or not the tab is active", async () => {
    const startedAt = new Date(START).toISOString();
    liveStore.seed([
      {
        threadId: THREAD,
        turnStartedAt: startedAt,
        roundStartedAt: startedAt,
        activity: { kind: "thinking", since: startedAt },
      },
    ]);
    setSystemTime(START + 47_000);

    for (const active of [false, true]) {
      const host = await renderTab(active);
      const timer = host.querySelector("[data-live-elapsed]");

      expect(timer?.textContent).toBe("47s");
      expect(timer?.className).toContain("tabular-nums");
      await act(async () => root?.unmount());
      root = null;
    }
  });
});
