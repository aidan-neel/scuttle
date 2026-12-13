import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act, useRef } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type HookModule = typeof import("../../../src/components/thread/useTranscriptSelection.ts");

let createRoot: ClientModule["createRoot"];
let useTranscriptSelection: HookModule["useTranscriptSelection"];
let endsTextDrag: HookModule["endsTextDrag"];
let selectionSpansTurns: HookModule["selectionSpansTurns"];
let mounted: { readonly root: Root; readonly host: HTMLElement } | null = null;
let clicks = 0;

beforeAll(async () => {
  GlobalRegistrator.register();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  ({ createRoot } = await import("react-dom/client"));
  ({ useTranscriptSelection, endsTextDrag, selectionSpansTurns } =
    await import("../../../src/components/thread/useTranscriptSelection.ts"));
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.host.remove();
  mounted = null;
  clicks = 0;
  window.getSelection()?.removeAllRanges();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

function Transcript() {
  const scroller = useRef<HTMLDivElement | null>(null);
  useTranscriptSelection(scroller);

  return (
    <div>
      <aside data-sidebar="">Sidebar</aside>
      <div ref={scroller} data-scroller="">
        <article data-turn-id="one">
          <p data-text="one">First message</p>
          <button type="button" data-embed="" onClick={() => (clicks += 1)}>
            Worker card
          </button>
        </article>
        <article data-turn-id="two">
          <p data-text="two">Second message</p>
        </article>
      </div>
      <input data-composer="" defaultValue="draft" />
    </div>
  );
}

const mount = () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(<Transcript />));
  mounted = { root, host };

  return host;
};

const pick = (host: HTMLElement, selector: string) => {
  const found = host.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`Missing ${selector}`);

  return found;
};

const pressSelectAll = (target: EventTarget) => {
  const event = new KeyboardEvent("keydown", {
    key: "a",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);

  return event;
};

const click = (target: Element, from: { x: number; y: number }, to: { x: number; y: number }) => {
  target.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: from.x, clientY: from.y }),
  );
  target.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, clientX: to.x, clientY: to.y }),
  );
};

describe("transcript select all", () => {
  test("selects only the transcript when text in it holds the selection", () => {
    const host = mount();
    const text = pick(host, "[data-text=one]");
    window.getSelection()?.collapse(text.firstChild, 2);
    const event = pressSelectAll(document.body);
    const scroller = pick(host, "[data-scroller]");
    const selection = window.getSelection();

    expect(event.defaultPrevented).toBe(true);
    expect(selection?.anchorNode).toBe(scroller);
    expect(selection?.toString()).toContain("Second message");
    expect(selection?.toString()).not.toContain("Sidebar");
  });

  test("selects the transcript when focus is on an embed inside it", () => {
    const host = mount();
    const event = pressSelectAll(pick(host, "[data-embed]"));

    expect(event.defaultPrevented).toBe(true);
  });

  test("leaves select all to the page when nothing in the transcript is selected", () => {
    const host = mount();
    const event = pressSelectAll(document.body);

    expect(event.defaultPrevented).toBe(false);
    expect(host.isConnected).toBe(true);
  });

  test("leaves select all native inside the composer field", () => {
    const host = mount();
    const event = pressSelectAll(pick(host, "[data-composer]"));

    expect(event.defaultPrevented).toBe(false);
  });

  test("leaves other chords alone", () => {
    const host = mount();
    window.getSelection()?.collapse(pick(host, "[data-text=one]").firstChild, 1);
    const event = new KeyboardEvent("keydown", {
      key: "c",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });
});

describe("click after a drag selection", () => {
  test("opens an embed on a plain click", () => {
    const host = mount();
    click(pick(host, "[data-embed]"), { x: 10, y: 10 }, { x: 10, y: 10 });

    expect(clicks).toBe(1);
  });

  test("swallows the click that ends a drag across the embed's text", () => {
    const host = mount();
    const embed = pick(host, "[data-embed]");
    window.getSelection()?.selectAllChildren(embed);
    click(embed, { x: 10, y: 10 }, { x: 90, y: 12 });

    expect(clicks).toBe(0);
  });

  test("opens an embed when the pointer moved but nothing is selected", () => {
    const host = mount();
    click(pick(host, "[data-embed]"), { x: 10, y: 10 }, { x: 90, y: 12 });

    expect(clicks).toBe(1);
  });

  test("opens an embed when the selection sits elsewhere in the transcript", () => {
    const host = mount();
    window.getSelection()?.selectAllChildren(pick(host, "[data-text=two]"));
    click(pick(host, "[data-embed]"), { x: 10, y: 10 }, { x: 90, y: 12 });

    expect(clicks).toBe(1);
  });
});

describe("endsTextDrag", () => {
  const selectedBody = () => {
    const range = document.createRange();
    range.selectNodeContents(document.body);

    return { isCollapsed: false, rangeCount: 1, getRangeAt: () => range };
  };

  test("ignores a pointer that stayed within the drag slop", () => {
    expect(endsTextDrag({ x: 5, y: 5 }, { x: 7, y: 6 }, selectedBody(), document.body)).toBe(false);
  });

  test("ignores a press that was never recorded", () => {
    expect(endsTextDrag(null, { x: 50, y: 5 }, selectedBody(), document.body)).toBe(false);
  });

  test("ignores a collapsed selection", () => {
    const collapsed = { ...selectedBody(), isCollapsed: true };

    expect(endsTextDrag({ x: 5, y: 5 }, { x: 50, y: 5 }, collapsed, document.body)).toBe(false);
  });
});

describe("selection change checks", () => {
  const nextFrame = () =>
    new Promise((resolve) => {
      requestAnimationFrame(() => resolve(null));
    });

  test("reads no selection while the composer outside the transcript holds focus", () => {
    const host = mount();
    const scroller = pick(host, "[data-scroller]");
    pick(host, "[data-composer]").focus();
    scroller.setAttribute("data-spans-turns", "");
    const read = spyOn(window, "getSelection");

    document.dispatchEvent(new Event("selectionchange"));

    expect(read).not.toHaveBeenCalled();
    expect(scroller.hasAttribute("data-spans-turns")).toBe(false);
    read.mockRestore();
  });

  test("checks once for repeated selection events in the same frame", async () => {
    const host = mount();
    const scroller = pick(host, "[data-scroller]");
    window.getSelection()?.selectAllChildren(pick(host, "[data-text=one]"));
    const read = spyOn(window, "getSelection");

    document.dispatchEvent(new Event("selectionchange"));
    document.dispatchEvent(new Event("selectionchange"));
    expect(read).not.toHaveBeenCalled();

    await nextFrame();
    expect(read).toHaveBeenCalledTimes(1);
    expect(scroller.hasAttribute("data-spans-turns")).toBe(false);
    read.mockRestore();
  });
});

describe("selectionSpansTurns", () => {
  const rangeOf = (host: HTMLElement, from: string, to: string) => {
    const start = pick(host, from).firstChild;
    const end = pick(host, to).firstChild;
    window.getSelection()?.setBaseAndExtent(start as Node, 0, end as Node, 3);

    return window.getSelection();
  };

  test("is false for a selection inside one turn", () => {
    const host = mount();
    const root = pick(host, "[data-scroller]");

    expect(selectionSpansTurns(root, rangeOf(host, "[data-text=one]", "[data-text=one]"))).toBe(
      false,
    );
  });

  test("is true for a selection from one turn to the next", () => {
    const host = mount();
    const root = pick(host, "[data-scroller]");

    expect(selectionSpansTurns(root, rangeOf(host, "[data-text=one]", "[data-text=two]"))).toBe(
      true,
    );
  });

  test("is true for a select all of the transcript", () => {
    const host = mount();
    const root = pick(host, "[data-scroller]");
    window.getSelection()?.selectAllChildren(root);

    expect(selectionSpansTurns(root, window.getSelection())).toBe(true);
  });

  test("is false with no selection", () => {
    const host = mount();

    expect(selectionSpansTurns(pick(host, "[data-scroller]"), null)).toBe(false);
  });

  test("is false for a selection inside a field outside the transcript", () => {
    const host = mount();
    window.getSelection()?.collapse(pick(host, "[data-sidebar]").firstChild, 2);

    expect(selectionSpansTurns(pick(host, "[data-scroller]"), window.getSelection())).toBe(false);
  });

  test("is true for a selection that starts outside the transcript and ends inside it", () => {
    const host = mount();
    const selection = window.getSelection();
    selection?.setBaseAndExtent(
      pick(host, "[data-sidebar]").firstChild as Node,
      0,
      pick(host, "[data-text=two]").firstChild as Node,
      3,
    );

    expect(selectionSpansTurns(pick(host, "[data-scroller]"), selection)).toBe(true);
  });
});
