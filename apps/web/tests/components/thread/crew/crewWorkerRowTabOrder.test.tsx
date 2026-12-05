import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { CrewMember } from "../../../../src/components/thread/crew/useCrew.ts";
import { resetRenderModeCache } from "../../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type RowModule = typeof import("../../../../src/components/thread/crew/CrewWorkerRow.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const WORKER: CrewMember = {
  delegationId: "delegation-scut-3",
  childThreadId: ThreadId.make("scut-3"),
  name: "SCUT-3",
  status: "running",
  createdAt: "2026-12-05T00:00:00.000Z",
  avatar: deriveBotAvatar("scut-3"),
  avatarSeed: "scut-3",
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
  rowModule = await import("../../../../src/components/thread/crew/CrewWorkerRow.tsx");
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

test("a crew dock worker row's name button is in the Tab order with a focus ring", async () => {
  const { CrewWorkerRow } = rowModule;
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = router;
  const app = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <ul>
          <CrewWorkerRow member={WORKER} returnFocusId="composer-lead" onRespond={async () => {}} />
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

  const name = [...host.querySelectorAll("button")].find((b) => b.textContent === "SCUT-3");
  expect(name?.getAttribute("tabindex")).toBe("0");
  expect(name?.className).toContain("focus-visible:shadow-focus");
});
