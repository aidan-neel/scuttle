import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { ActivityId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeTurn, TEST_TIME } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type MarkdownModule = typeof import("../../../src/components/thread/MarkdownView.tsx");
type ProgressModule = typeof import("../../../src/components/thread/WorkProgress.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: ClientModule;
let markdown: MarkdownModule;
let progress: ProgressModule;
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    useNavigate: () => () => Promise.resolve(),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  markdown = await import("../../../src/components/thread/MarkdownView.tsx");
  progress = await import("../../../src/components/thread/WorkProgress.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const mount = async (node: ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(node);
  });

  return host;
};

const expectTabbable = (element: Element | null | undefined) => {
  expect(element?.getAttribute("tabindex")).toBe("0");
  expect(element?.className).toContain("focus-visible:shadow-focus");
};

const byText = (host: HTMLElement, selector: string, text: string) =>
  [...host.querySelectorAll(selector)].find((el) => el.textContent?.includes(text));

describe("Work trace Tab order", () => {
  test("the Worked for summary and each tool call toggle are in the Tab order with a focus ring", async () => {
    const turn = makeTurn("thread-1", "turn-1", {
      status: "completed",
      completedAt: "2026-11-26T00:00:09.000Z",
      activities: [
        {
          id: ActivityId.make("act-1"),
          turnId: TurnId.make("turn-1"),
          threadId: ThreadId.make("thread-1"),
          kind: "file",
          label: "Read src/math.ts",
          activeLabel: "Reading src/math.ts",
          detail: "export const add = (a, b) => a + b;",
          status: "completed",
          startedAt: TEST_TIME,
        },
      ],
    });
    const host = await mount(<progress.WorkProgress turn={turn} />);
    const summary = host.querySelector<HTMLButtonElement>("button[aria-controls]");
    expectTabbable(summary);

    await act(async () => summary?.click());

    expectTabbable(byText(host, "li button", "Read src/math.ts"));
  });
});

describe("Markdown link Tab order", () => {
  test("external, pull request, issue and thread links are in the Tab order with a focus ring", async () => {
    const content = [
      "See [docs](https://example.invalid/docs),",
      "[#7](https://github.com/o/r/pull/7),",
      "[SCUT-1](/issues?issue=SCUT-1)",
      "and [worker](scuttle-thread://scut-3).",
    ].join(" ");
    const host = await mount(<markdown.MarkdownView content={content} />);

    for (const label of ["docs", "#7", "SCUT-1", "worker"]) {
      expectTabbable(byText(host, "a", label));
    }
  });
});
