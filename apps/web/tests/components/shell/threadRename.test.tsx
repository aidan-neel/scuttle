import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { THREAD_TITLE_MAX_LENGTH } from "@scuttle/contracts";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { makeThread } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type TabPartsModule = typeof import("../../../src/components/shell/WorkspaceTabParts.tsx");
type RowModule = typeof import("../../../src/components/shell/ThreadRow.tsx");

let client: ClientModule;
let tabParts: TabPartsModule;
let rowModule: RowModule;
let root: Root | null = null;

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/context-menu", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  tabParts = await import("../../../src/components/shell/WorkspaceTabParts.tsx");
  rowModule = await import("../../../src/components/shell/ThreadRow.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
  resetRenderModeCache();
});

const noop = () => undefined;

const TAB_MENU = { rename: noop, close: noop, closeOthers: null, closeToRight: null };

function TabHarness({ title }: { readonly title: string }) {
  const [renaming, setRenaming] = useState(true);
  const { ThreadTab } = tabParts;

  return (
    <div role="tablist">
      <ThreadTab
        title={title}
        threadId="thread-rename"
        active
        renaming={renaming}
        cue={{ kind: "idle" }}
        menu={TAB_MENU}
        onSelect={noop}
        onPrefetch={noop}
        onRename={() => setRenaming(false)}
      >
        <span />
      </ThreadTab>
      <button type="button">Elsewhere</button>
    </div>
  );
}

function RowHarness({ title }: { readonly title: string }) {
  const [renaming, setRenaming] = useState(true);
  const { ThreadRow } = rowModule;
  const actions = {
    open: noop,
    settle: noop,
    stop: noop,
    remove: noop,
    rename: noop,
    openWorkers: noop,
    finishRename: () => setRenaming(false),
  };

  return (
    <>
      <ThreadRow
        thread={makeThread("a", { title })}
        selected={false}
        unread={false}
        renaming={renaming}
        workerCount={0}
        actions={actions}
      />
      <button type="button">Elsewhere</button>
    </>
  );
}

const mount = async (node: React.ReactNode) => {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
};

const titleInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Thread title"]');
  if (input === null) throw new Error("The rename field is not on screen.");
  return input;
};

const press = async (key: "Enter" | "Escape") => {
  const input = titleInput();
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
};

const clickElsewhere = async () => {
  const elsewhere = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Elsewhere",
  );
  if (elsewhere === undefined) throw new Error("The Elsewhere button is not on screen.");
  await act(async () => {
    document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    elsewhere.focus();
  });
  return elsewhere;
};

const surfaces = [
  {
    name: "tab",
    harness: (title: string) => <TabHarness title={title} />,
    returnTarget: () => document.querySelector('[role="tab"]'),
  },
  {
    name: "sidebar row",
    harness: (title: string) => <RowHarness title={title} />,
    returnTarget: () => document.querySelector('button[aria-label="Old title"]'),
  },
] as const;

describe("inline thread rename", () => {
  test("the tab rename field is a text field outside any tab role", async () => {
    await mount(<TabHarness title="Old title" />);
    const input = titleInput();

    expect(input.closest('[role="tab"]')).toBeNull();
    expect(document.querySelector(tabParts.ACTIVE_TAB_SELECTOR)?.contains(input)).toBe(true);
  });

  for (const surface of surfaces) {
    for (const key of ["Enter", "Escape"] as const) {
      test(`${key} in the ${surface.name} rename returns focus to the ${surface.name}`, async () => {
        await mount(surface.harness("Old title"));
        expect(document.activeElement).toBe(titleInput());

        await press(key);

        const target = surface.returnTarget();
        expect(target).not.toBeNull();
        expect(document.activeElement).toBe(target);
      });
    }

    test(`clicking away from the ${surface.name} rename leaves focus where it went`, async () => {
      await mount(surface.harness("Old title"));

      const elsewhere = await clickElsewhere();

      expect(document.querySelector('input[aria-label="Thread title"]')).toBeNull();
      expect(document.activeElement).toBe(elsewhere);
    });
  }

  test("the field caps titles at the shared limit", async () => {
    await mount(<RowHarness title="Old title" />);

    expect(THREAD_TITLE_MAX_LENGTH).toBe(72);
    expect(titleInput().maxLength).toBe(THREAD_TITLE_MAX_LENGTH);
  });

  test("the count appears from 60 characters and the limit is announced at 72", async () => {
    const status = () => document.querySelector('[role="status"]')?.textContent ?? null;
    const visibleCount = () => document.querySelector("[aria-hidden]")?.textContent ?? null;

    await mount(<TabHarness title={"a".repeat(59)} />);
    expect(document.body.textContent).not.toContain("/72");
    expect(status()).toBe("");

    await mount(<TabHarness title={"a".repeat(60)} />);
    expect(visibleCount()).toBe("60/72");
    expect(status()).toBe("");

    await mount(<RowHarness title={"a".repeat(72)} />);
    expect(document.body.textContent).toContain("72/72");
    expect(status()).toBe("Titles are limited to 72 characters");
  });
});
