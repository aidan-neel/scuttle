import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { PrCheckItem, PrSnapshot, Thread } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { makeEntry } from "../../support/pullRequestFixtures.ts";
import { makeThread } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type DetailModule = typeof import("../../../src/components/pulls/PullRequestDetail.tsx");
type GroupsModule = typeof import("../../../src/components/pulls/pullRequestGroups.ts");

const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const CHECKS: ReadonlyArray<PrCheckItem> = Array.from({ length: 10 }, (_, index) => ({
  name: `check-${index}`,
  status: "passed",
}));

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
  passedChecks: 10,
  failedChecks: 0,
  pendingChecks: 0,
  checks: CHECKS,
  comments: [],
  updatedAt: "2026-12-04T10:00:00.000Z",
};

let original: Record<string, unknown>;
let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let router: RouterModule;
let detail: DetailModule;
let groups: GroupsModule;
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
  router = await import("@tanstack/react-router");
  detail = await import("../../../src/components/pulls/PullRequestDetail.tsx");
  groups = await import("../../../src/components/pulls/pullRequestGroups.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(PLATFORM, () => original);
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async (threads: ReadonlyArray<Thread> = []) => {
  const { PullRequestDetail } = detail;
  const { findOriginThread } = groups;
  const entry = makeEntry(640);
  const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
    router;
  const rootRoute = createRootRoute();
  const pullsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/pulls",
    component: () => (
      <PullRequestDetail
        entry={entry}
        thread={findOriginThread(threads, entry)}
        watch={undefined}
        watchThread={undefined}
        showBack
      />
    ),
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
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  return host;
};

describe("PullRequestDetail keyboard access", () => {
  test("puts the narrow-mode back link in the WebKit Tab order", async () => {
    const host = await render();
    const back = [...host.querySelectorAll("a")].find((link) =>
      link.textContent?.includes("Pull requests"),
    );

    expect(back?.getAttribute("tabindex")).toBe("0");
  });

  test("puts the hidden-checks toggle in the WebKit Tab order", async () => {
    const host = await render();
    const more = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "2 more",
    );

    expect(more?.getAttribute("tabindex")).toBe("0");
  });

  test("moves focus to the first revealed check after N more", async () => {
    const host = await render();
    const more = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "2 more",
    );
    if (more === undefined) throw new Error("The 2 more toggle is not on screen.");
    more.focus();
    await act(async () => more.click());

    expect(document.activeElement?.tagName).toBe("LI");
    expect(document.activeElement?.textContent).toContain("check-8");
    expect(document.activeElement?.getAttribute("aria-label")).toStartWith("check-8, ");
    expect(more.isConnected).toBe(true);
    expect(more.textContent).toBe("Show fewer");
    expect(more.getAttribute("aria-expanded")).toBe("true");
  });

  test("keeps focus on the toggle after Show fewer", async () => {
    const host = await render();
    const toggle = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "2 more",
    );
    if (toggle === undefined) throw new Error("The 2 more toggle is not on screen.");
    await act(async () => toggle.click());
    toggle.focus();
    await act(async () => toggle.click());

    expect(document.activeElement === toggle).toBe(true);
    expect(toggle.textContent).toBe("2 more");
    expect(host.textContent).not.toContain("check-8");
  });
});

describe("PullRequestDetail origin", () => {
  const onBranch = (id: string, title: string, runtime: Thread["runtime"]) =>
    makeThread(id, { projectId: ProjectId.make("p1"), title, runtime, branch: "cache-node" });

  test("names the bot whose worktree thread opened the pull request", async () => {
    const host = await render([
      onBranch("lead", "Captain", "local"),
      onBranch("w", "Ada", "worktree"),
    ]);

    expect(host.textContent).toContain("Opened from Ada");
  });

  test("shows no origin when only a local thread sits on the pull request's branch", async () => {
    const host = await render([onBranch("lead", "Captain", "local")]);

    expect(host.textContent).not.toContain("Opened from");
  });
});
