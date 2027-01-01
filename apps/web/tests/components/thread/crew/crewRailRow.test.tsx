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

const renderRow = async (member: CrewMember) => {
  const { CrewRailRow } = rowModule;
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = router;
  const app = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <ul>
          <CrewRailRow member={member} />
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
  test("shows the task, its status, model and branch from one link to the thread", async () => {
    const host = await renderRow({ ...WORKER, branch: "count-to-120" });
    const row = host.querySelector("a");

    expect(host.querySelectorAll("a, button")).toHaveLength(1);
    expect(row?.getAttribute("href")).toBe("/threads/scut-3");
    expect(row?.tabIndex).toBe(0);
    expect(row?.className).toContain("focus-visible:shadow-focus");
    expect(row?.textContent).toContain("Count to 120");
    expect(row?.textContent).toContain("Claude Opus 5.5 · count-to-120");
    expect(row?.querySelector("[data-worker-clock]")).not.toBeNull();
  });

  test("says what a worker is on only while there is something to say", async () => {
    const working = await renderRow(WORKER);
    expect(working.querySelectorAll("[data-worker-line]")).toHaveLength(1);

    await act(async () => root?.unmount());
    const done = await renderRow({
      ...WORKER,
      status: "completed",
      completedAt: "2026-12-05T00:02:00.000Z",
    });
    expect(done.querySelector("[data-worker-line]")).toBeNull();
    expect(done.querySelector("[data-worker-clock]")?.textContent).toBe("2m 00s");
  });
});
