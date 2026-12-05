import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { GalleryImage } from "../../../src/components/thread/markdownImages.ts";
import type { OpenerReturnFocus } from "../../../src/lib/openerReturnFocus.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type LightboxModule = typeof import("../../../src/components/thread/ImageGalleryLightbox.tsx");
type DialogShellModule = typeof import("../../../src/components/ui/DialogShell.tsx");
type ButtonModule = typeof import("../../../src/components/ui/Button.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const TOOLTIP = "[data-tooltip-popup]";
const noop = () => undefined;
const NO_OPENER: OpenerReturnFocus = { popupRef: { current: null }, finalFocus: () => true };

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: MotionModule;
let ImageGalleryLightbox: LightboxModule["ImageGalleryLightbox"];
let DialogShell: DialogShellModule["DialogShell"];
let DialogCloseButton: DialogShellModule["DialogCloseButton"];
let Button: ButtonModule["Button"];
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  ({ ImageGalleryLightbox } =
    await import("../../../src/components/thread/ImageGalleryLightbox.tsx"));
  ({ DialogShell, DialogCloseButton } = await import("../../../src/components/ui/DialogShell.tsx"));
  ({ Button } = await import("../../../src/components/ui/Button.tsx"));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const render = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  await settle();
};

const find = (selector: string) => {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`Expected ${selector} to be rendered`);
  return element;
};

const press = async (key: string) => {
  const target = document.activeElement ?? document.body;
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  await settle();
};

const tabTo = async (selector: string) => {
  await press("Tab");
  await act(async () => find(selector).focus());
  await settle();
};

const hover = async (selector: string) => {
  const element = find(selector);
  await act(async () => {
    element.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    element.dispatchEvent(new MouseEvent("mouseenter"));
    element.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  });
  await settle();
};

const unhover = async (selector: string) => {
  const element = find(selector);
  await act(async () => {
    element.dispatchEvent(new MouseEvent("mouseleave"));
  });
  await settle();
};

const remote = (name: string): GalleryImage => ({
  source: { kind: "remote", url: `https://example.com/${name}` },
  alt: name,
  name,
});

function ToolDialog({
  onOpenChange,
  children,
}: {
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <DialogShell open onOpenChange={onOpenChange} className="w-96">
      {children}
    </DialogShell>
  );
}

describe("Escape with a tooltipped control in a dialog", () => {
  test("one Escape closes the image lightbox after Download takes initial focus", async () => {
    const onClose = mock(noop);
    await render(
      <ImageGalleryLightbox
        images={[remote("shot.png")]}
        index={0}
        onIndexChange={noop}
        onClose={onClose}
        returnFocus={NO_OPENER}
      />,
    );

    expect(document.activeElement?.getAttribute("aria-label")).toBe("Download image");
    expect(document.querySelector(TOOLTIP)).toBeNull();
    await press("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("one Escape closes a dialog whose first focusable control is a tooltipped Close button", async () => {
    const onOpenChange = mock((_open: boolean) => undefined);
    await render(
      <ToolDialog onOpenChange={onOpenChange}>
        <DialogCloseButton />
        <p>Profile</p>
      </ToolDialog>,
    );

    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
    expect(document.querySelector(TOOLTIP)).toBeNull();
    await press("Escape");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  test("Tab onto a tooltipped button shows its tooltip, and one Escape still closes the dialog", async () => {
    const onOpenChange = mock((_open: boolean) => undefined);
    await render(
      <ToolDialog onOpenChange={onOpenChange}>
        <Button type="button">First</Button>
        <Button type="button" size="icon" aria-label="Collapse sidebar">
          C
        </Button>
      </ToolDialog>,
    );

    await tabTo('[aria-label="Collapse sidebar"]');
    expect(find(TOOLTIP).textContent).toBe("Collapse sidebar");
    await press("Escape");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  test("one Escape closes a dialog while another control's hover tooltip shows", async () => {
    const onOpenChange = mock((_open: boolean) => undefined);
    await render(
      <ToolDialog onOpenChange={onOpenChange}>
        <Button type="button">First</Button>
        <Button type="button" size="icon" aria-label="Download image" tooltipDelay={0}>
          D
        </Button>
      </ToolDialog>,
    );

    await hover('[aria-label="Download image"]');
    expect(find(TOOLTIP).textContent).toBe("Download image");
    expect(document.activeElement?.textContent).toBe("First");
    await press("Escape");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });
});

describe("Tooltips outside a dialog", () => {
  test("hover opens the tooltip and leaving closes it", async () => {
    await render(
      <Button type="button" size="icon" aria-label="Reload page" tooltipDelay={0}>
        R
      </Button>,
    );

    await hover('[aria-label="Reload page"]');
    expect(find(TOOLTIP).textContent).toBe("Reload page");
    await unhover('[aria-label="Reload page"]');
    expect(document.querySelector(TOOLTIP)).toBeNull();
  });

  test("focus after Tab opens the tooltip, but focus moved by code after another key does not", async () => {
    await render(
      <>
        <Button type="button" size="icon" aria-label="Open sidebar">
          O
        </Button>
        <Button type="button">Elsewhere</Button>
      </>,
    );

    await press("Escape");
    await act(async () => find('[aria-label="Open sidebar"]').focus());
    await settle();
    expect(document.querySelector(TOOLTIP)).toBeNull();

    await act(async () => find("button:not([aria-label])").focus());
    await tabTo('[aria-label="Open sidebar"]');
    expect(find(TOOLTIP).textContent).toBe("Open sidebar");
  });

  test("Escape on a focused control's own tooltip closes only the tooltip", async () => {
    const onWindowEscape = mock((_event: KeyboardEvent) => undefined);
    window.addEventListener("keydown", onWindowEscape);
    await render(
      <Button type="button" size="icon" aria-label="Add context">
        A
      </Button>,
    );

    await tabTo('[aria-label="Add context"]');
    expect(find(TOOLTIP).textContent).toBe("Add context");
    onWindowEscape.mockClear();
    await press("Escape");
    window.removeEventListener("keydown", onWindowEscape);

    expect(document.querySelector(TOOLTIP)).toBeNull();
    expect(onWindowEscape).not.toHaveBeenCalled();
  });
});
