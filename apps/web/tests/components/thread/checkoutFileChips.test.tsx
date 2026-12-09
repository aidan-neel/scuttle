import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { CheckoutFile } from "@scuttle/contracts";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ViewerModule = typeof import("../../../src/components/thread/CheckoutFileViewer.tsx");
type MarkdownModule = typeof import("../../../src/components/thread/MarkdownView.tsx");

const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const reads: Array<{ readonly threadId: string; readonly path: string }> = [];
let served: (path: string) => Promise<CheckoutFile>;
let originals: { platform: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let viewer: ViewerModule;
let markdown: MarkdownModule;
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    platform: { ...(await import(PLATFORM)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(PLATFORM, () => ({
    ...originals.platform,
    getPlatformApi: async () => ({
      readCheckoutFile: async (threadId: string, path: string) => {
        reads.push({ threadId, path });
        return served(path);
      },
    }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Reflect.set(HTMLElement.prototype, "scrollIntoView", () => undefined);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  viewer = await import("../../../src/components/thread/CheckoutFileViewer.tsx");
  markdown = await import("../../../src/components/thread/MarkdownView.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  reads.length = 0;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(PLATFORM, () => originals.platform);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const REPLY =
  "Edit `README.md` and `apps/web/src/App.tsx:3`, then run `bun run check` on `turn.status`.";

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

const mount = async (node: ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(node));
  return host;
};

const inThread = (content: string) => (
  <viewer.CheckoutFileProvider threadId="thread-1">
    <markdown.MarkdownView content={content} />
  </viewer.CheckoutFileProvider>
);

const chip = (path: string) =>
  document.querySelector<HTMLElement>(`[role="button"][data-file-chip="${path}"]`);

const press = async (target: HTMLElement | null, key: string) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => target?.dispatchEvent(event));
  return event.defaultPrevented;
};

const SERVED_APP: CheckoutFile = {
  path: "apps/web/src/App.tsx",
  content: "import a from 'a';\n\nexport const App = () => null;\n",
  sizeBytes: 52,
  truncated: false,
};

describe("inline repo file chips", () => {
  test("turn repo paths into file chips and leave other inline code alone", async () => {
    const host = await mount(inThread(REPLY));

    expect([...host.querySelectorAll("[data-file-chip]")].map((el) => el.textContent)).toEqual([
      "README.md",
      "apps/web/src/App.tsx:3",
    ]);
    const plain = [...host.querySelectorAll("code")].filter(
      (el) => el.closest("[data-file-chip]") === null,
    );
    expect(plain.map((el) => el.textContent)).toEqual(["bun run check", "turn.status"]);
    expect(chip("README.md")?.getAttribute("tabindex")).toBe("0");
    expect(chip("README.md")?.className).toContain("focus-visible:shadow-focus");
  });

  test("render a chip as inline text so it keeps the line height of a plain pill", async () => {
    await mount(inThread(REPLY));
    const readme = chip("README.md");

    expect(readme?.tagName).toBe("SPAN");
    expect(readme?.className.split(" ")).toContain("inline");
    expect(readme?.className).toContain("font-mono");
    expect(readme?.querySelector("button, code")).toBeNull();
    expect(readme?.querySelector("svg")?.getAttribute("class")).toContain("size-[0.875em]");
  });

  test("open a focused chip on Enter and Space and keep Space from scrolling the page", async () => {
    served = async () => SERVED_APP;
    await mount(inThread(REPLY));

    expect(await press(chip("apps/web/src/App.tsx"), "Tab")).toBe(false);
    expect(await press(chip("apps/web/src/App.tsx"), " ")).toBe(true);
    await settle();
    expect(reads).toEqual([{ threadId: "thread-1", path: "apps/web/src/App.tsx" }]);

    reads.length = 0;
    expect(await press(chip("README.md"), "Enter")).toBe(true);
    await settle();
    expect(reads.map((read) => read.path)).toEqual(["README.md"]);
  });

  test("keep every inline code a plain pill outside a thread", async () => {
    const host = await mount(<markdown.MarkdownView content={REPLY} />);

    expect(host.querySelector("[data-file-chip]")).toBeNull();
    expect(host.querySelectorAll("code").length).toBe(4);
  });

  test("open the thread's checkout file at the cited line on click", async () => {
    served = async (path) => ({
      path,
      content: "import a from 'a';\n\nexport const App = () => null;\n",
      sizeBytes: 52,
      truncated: false,
    });
    await mount(inThread(REPLY));

    await act(async () => chip("apps/web/src/App.tsx")?.click());
    await settle();

    expect(reads).toEqual([{ threadId: "thread-1", path: "apps/web/src/App.tsx" }]);
    const view = document.querySelector('[data-file-viewer="apps/web/src/App.tsx"]');
    expect(view?.textContent).toContain("apps/web/src/App.tsx:3");
    expect(view?.querySelector("[data-target-line]")?.getAttribute("data-file-line")).toBe("3");
    expect(view?.querySelector("[data-target-line]")?.textContent).toContain(
      "export const App = () => null;",
    );
  });

  test("say why a file can't be shown", async () => {
    served = async () => {
      throw new Error('No file exists at "README.md" in this thread\'s checkout.');
    };
    await mount(inThread(REPLY));

    await act(async () => chip("README.md")?.click());
    await settle();

    expect(document.querySelector('[data-file-viewer] [role="alert"]')?.textContent).toContain(
      'No file exists at "README.md"',
    );
  });
});
