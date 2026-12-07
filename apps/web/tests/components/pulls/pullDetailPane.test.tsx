import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { PrSnapshot } from "@scuttle/contracts";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { PullRequestGroup } from "../../../src/components/pulls/pullRequestGroups.ts";
import { makeEntry } from "../../support/pullRequestFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type RouterModule = typeof import("@tanstack/react-router");
type PaneModule = typeof import("../../../src/components/pulls/PullDetailPane.tsx");
type DetailModule = typeof import("../../../src/components/pulls/PullRequestDetail.tsx");
type ListModule = typeof import("../../../src/components/pulls/PullRequestList.tsx");
type WidthModule = typeof import("../../../src/components/pulls/pullDetailWidth.ts");
type FocusModule = typeof import("../../../src/components/pulls/useDetailPaneFocus.ts");

const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);
const STORAGE_KEY = "scuttle.pulls-detail-width.v2";

const SNAPSHOT: PrSnapshot = {
  forge: "github",
  repo: "acme/electrobun",
  number: 640,
  title: "Cache node modules between runs",
  url: "https://github.com/acme/electrobun/pull/640",
  state: "open",
  isDraft: false,
  headSha: "abc123",
  headBranch: "cache-node",
  baseBranch: "main",
  mergeable: "mergeable",
  passedChecks: 0,
  failedChecks: 0,
  pendingChecks: 0,
  checks: [],
  comments: [],
  updatedAt: "2026-12-04T10:00:00.000Z",
};

const GROUPS: ReadonlyArray<PullRequestGroup> = [
  { id: "ready", label: "Ready to merge", entries: [makeEntry(640), makeEntry(641)] },
];
const ENTRIES = GROUPS.flatMap((group) => group.entries);

let original: Record<string, unknown>;
let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: MotionModule;
let router: RouterModule;
let pane: PaneModule;
let detail: DetailModule;
let list: ListModule;
let width: WidthModule;
let focus: FocusModule;
let root: Root | null = null;

beforeAll(async () => {
  original = { ...(await import(PLATFORM)) };
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(PLATFORM, () => ({
    ...original,
    getPlatformApi: async () => ({ readPr: async () => SNAPSHOT }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  router = await import("@tanstack/react-router");
  pane = await import("../../../src/components/pulls/PullDetailPane.tsx");
  detail = await import("../../../src/components/pulls/PullRequestDetail.tsx");
  list = await import("../../../src/components/pulls/PullRequestList.tsx");
  width = await import("../../../src/components/pulls/pullDetailWidth.ts");
  focus = await import("../../../src/components/pulls/useDetailPaneFocus.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  await mock.module(PLATFORM, () => original);
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const render = async () => {
  const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
    router;
  const { PullDetailPane } = pane;
  const { PullRequestDetail } = detail;
  const { PullRequestList } = list;
  const { PULL_DETAIL, usePullDetailWidth } = width;
  const { useDetailPaneFocus } = focus;
  const { AnimatePresence } = motion;
  const rootRoute = createRootRoute();
  const pullsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/pulls",
    validateSearch: (search: Record<string, unknown>): { readonly pr?: string } =>
      typeof search["pr"] === "string" ? { pr: search["pr"] } : {},
    component: function Harness() {
      const { pr } = pullsRoute.useSearch();
      const navigate = pullsRoute.useNavigate();
      const detailWidth = usePullDetailWidth();
      const selected = ENTRIES.find((entry) => entry.key === pr);
      useDetailPaneFocus(selected?.key ?? null, true);

      return (
        <div>
          <PullRequestList groups={GROUPS} selectedKey={selected?.key ?? null} watches={[]} />
          <AnimatePresence initial={false}>
            {selected !== undefined && (
              <PullDetailPane
                key="detail"
                width={detailWidth.width}
                bounds={PULL_DETAIL}
                contentKey={selected.key}
                onResize={detailWidth.resize}
                onResizeEnd={detailWidth.commit}
                onReset={detailWidth.reset}
                onClose={() => {
                  void navigate({ to: "/pulls", search: {}, replace: true });
                }}
              >
                <PullRequestDetail
                  entry={selected}
                  thread={undefined}
                  watch={undefined}
                  watchThread={undefined}
                  showBack={false}
                />
              </PullDetailPane>
            )}
          </AnimatePresence>
        </div>
      );
    },
  });
  const app = createRouter({
    routeTree: rootRoute.addChildren([pullsRoute]),
    history: createMemoryHistory({ initialEntries: ["/pulls"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  await app.load();
  await act(async () => {
    root = client.createRoot(host);
    root.render(<RouterProvider router={app} />);
  });
  await settle();

  return host;
};

const detailPane = () => document.querySelector<HTMLElement>("[data-pull-detail]");

const waitUntil = async (ready: () => boolean, label: string) => {
  const deadline = Date.now() + 2_000;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 16));
    });
  }
};

const paneGone = () => waitUntil(() => detailPane() === null, "the pane to close");

const separator = () => {
  const handle = document.querySelector<HTMLElement>('[role="separator"]');
  if (handle === null) throw new Error("The detail resize handle is not on screen.");
  return handle;
};

const paneWidth = () => separator().getAttribute("aria-valuenow");

const openRow = async (key: string) => {
  const row = document.querySelector<HTMLElement>(`[data-pull-key="${key}"]`);
  if (row === null) throw new Error(`Row ${key} is not on screen.`);
  await act(async () => row.click());
  await settle();
  return row;
};

const press = async (target: Element, key: string) => {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  await settle();
};

describe("Pull request detail pane", () => {
  test("renders no detail pane and selects no row when the page opens without ?pr", async () => {
    await render();

    expect(detailPane()).toBeNull();
    expect(document.querySelector("[data-pull-row][aria-current]")).toBeNull();
  });

  test("opens the detail pane and settles at the 600px default width when a row is clicked", async () => {
    await render();
    const row = await openRow("p1:641");

    expect(paneWidth()).toBe("600");
    expect(row.hasAttribute("aria-current")).toBe(true);
    expect(document.querySelector("#pull-detail-title")?.textContent).toBe(
      "Cache node modules between runs",
    );
  });

  test("keeps the same pane when another row is selected", async () => {
    await render();
    await openRow("p1:640");
    expect(paneWidth()).toBe("600");
    const pane = detailPane();

    await openRow("p1:641");

    expect(detailPane()).toBe(pane);
    expect(paneWidth()).toBe("600");
  });

  test("closes the pane from the close button and returns focus to the selected row", async () => {
    await render();
    const row = await openRow("p1:641");
    const close = document.querySelector<HTMLElement>('[aria-label="Close pull request details"]');
    if (close === null) throw new Error("The close button is not on screen.");

    expect(close.getAttribute("tabindex")).toBe("0");
    await act(async () => close.focus());
    await act(async () => close.click());
    await settle();

    expect(document.activeElement).toBe(row);
    await paneGone();
  });

  test("closes the pane on Escape from inside it and returns focus to the selected row", async () => {
    await render();
    const row = await openRow("p1:640");
    const close = document.querySelector<HTMLElement>('a[aria-label="Close pull request details"]');
    if (close === null) throw new Error("The close button is not on screen.");
    await act(async () => close.focus());

    await press(close, "Escape");

    expect(document.activeElement).toBe(row);
    await paneGone();
  });

  test("keeps the pane open on Escape from a text field inside it", async () => {
    await render();
    await openRow("p1:640");
    const field = document.createElement("input");
    detailPane()?.querySelector("article")?.append(field);

    await press(field, "Escape");

    expect(detailPane()?.hasAttribute("inert")).toBe(false);
  });

  test("resizes with the keyboard within the min and max and persists the width", async () => {
    await render();
    await openRow("p1:640");
    expect(paneWidth()).toBe("600");

    await press(separator(), "ArrowLeft");
    expect(paneWidth()).toBe("616");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("616");

    await press(separator(), "End");
    expect(paneWidth()).toBe("1040");
    expect(separator().getAttribute("aria-valuemax")).toBe("1040");

    await press(separator(), "Home");
    await press(separator(), "ArrowRight");
    expect(paneWidth()).toBe("420");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("420");
  });

  test("widens 1:1 on a leftward drag, clamps at the max, and persists on release", async () => {
    await render();
    await openRow("p1:640");
    expect(paneWidth()).toBe("600");
    const handle = separator();
    handle.setPointerCapture = () => undefined;
    const pointer = (type: string, clientX: number) =>
      new PointerEvent(type, { clientX, button: 0, pointerId: 1, bubbles: true });

    await act(async () => handle.dispatchEvent(pointer("pointerdown", 1000)));
    await act(async () => handle.dispatchEvent(pointer("pointermove", 880)));
    expect(paneWidth()).toBe("720");
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    await act(async () => handle.dispatchEvent(pointer("pointermove", 100)));
    await act(async () => handle.dispatchEvent(pointer("pointerup", 100)));
    expect(paneWidth()).toBe("1040");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("1040");
  });

  test("reopens at the persisted width", async () => {
    localStorage.setItem(STORAGE_KEY, "712");
    await render();
    await openRow("p1:640");

    expect(paneWidth()).toBe("712");
  });

  test("opens at the new default for a user who kept the old 400px width", async () => {
    localStorage.setItem("scuttle.pulls-detail-width.v1", "400");
    await render();
    await openRow("p1:640");

    expect(paneWidth()).toBe("600");
  });
});
