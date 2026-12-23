import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { CrewMember } from "../../../../src/components/thread/crew/useCrew.ts";
import { resetRenderModeCache } from "../../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type RowModule = typeof import("../../../../src/components/thread/crew/CrewRailRow.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const WORKER: CrewMember = {
  starting: false,
  delegationId: "delegation-scut-3",
  childThreadId: ThreadId.make("scut-3"),
  name: "SCUT-3",
  status: "running",
  createdAt: "2026-12-05T00:00:00.000Z",
  look: { kind: "bot", avatar: deriveBotAvatar("scut-3") },
  model: "Claude Opus 5.5",
  isBot: false,
  brief: "Count to 120",
};

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let router: RouterModule;
let rowModule: RowModule;
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  router = await import("@tanstack/react-router");
  rowModule = await import("../../../../src/components/thread/crew/CrewRailRow.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderRow = async (member: CrewMember, open: boolean, onToggle: () => void = () => {}) => {
  const { CrewRailRow } = rowModule;
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = router;
  const app = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <ul>
          <CrewRailRow member={member} open={open} onToggle={onToggle} />
        </ul>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  await app.load();
  await act(async () => {
    root = client.createRoot(host);
    root.render(<RouterProvider router={app} />);
  });

  return host;
};

describe("CrewRailRow", () => {
  test("shows the task, its status and the model from one Tab stop", async () => {
    const toggles: Array<string> = [];
    const host = await renderRow(WORKER, false, () => toggles.push("toggled"));
    const row = host.querySelector("button");
    await act(async () => row?.click());

    expect(row?.tabIndex).toBe(0);
    expect(row?.className).toContain("focus-visible:shadow-focus");
    expect(row?.getAttribute("aria-expanded")).toBe("false");
    expect(row?.textContent).toContain("Count to 120");
    expect(row?.textContent).toContain("Working");
    expect(row?.textContent).toContain("Claude Opus 5.5");
    expect(toggles).toEqual(["toggled"]);
    expect(host.querySelector("a")).toBeNull();
  });

  test("links to the worker's thread once opened", async () => {
    const host = await renderRow(WORKER, true);
    const link = host.querySelector("a");

    expect(link?.textContent).toBe("Open thread");
    expect(link?.getAttribute("href")).toBe("/threads/scut-3");
    expect(link?.tabIndex).toBe(0);
  });
});
