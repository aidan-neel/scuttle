import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, useRef } from "react";
import type { Root } from "react-dom/client";
import type { ScrollHold } from "../../../src/components/thread/useStickToBottom.ts";

type ClientModule = typeof import("react-dom/client");
type SelectionModule = typeof import("../../../src/components/thread/useTranscriptSelection.ts");
type WindowModule = typeof import("../../../src/components/thread/useTurnWindow.ts");

let createRoot: ClientModule["createRoot"];
let useTranscriptSelection: SelectionModule["useTranscriptSelection"];
let useTurnWindow: WindowModule["useTurnWindow"];
let mounted: { readonly root: Root; readonly host: HTMLElement } | null = null;

const TURNS = 26;
const scrollHold: ScrollHold = {
  isPinned: () => true,
  holdPlace: () => () => {},
  holdEnd: () => () => {},
  travelLeft: () => 0,
} as unknown as ScrollHold;

beforeAll(async () => {
  GlobalRegistrator.register();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  ({ createRoot } = await import("react-dom/client"));
  ({ useTranscriptSelection } =
    await import("../../../src/components/thread/useTranscriptSelection.ts"));
  ({ useTurnWindow } = await import("../../../src/components/thread/useTurnWindow.ts"));
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.host.remove();
  mounted = null;
  window.getSelection()?.removeAllRanges();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

function LongTranscript() {
  const scroller = useRef<HTMLDivElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const { window: turnWindow } = useTurnWindow({
    threadId: "long",
    total: TURNS,
    scrollRef: scroller,
    listRef: list,
    scrollHold,
    revealIndex: -1,
  });
  useTranscriptSelection(scroller);

  return (
    <div ref={scroller} data-scroller="">
      <div ref={list}>
        {Array.from({ length: TURNS - turnWindow.start }, (_, offset) => {
          const index = turnWindow.start + offset;

          return (
            <article key={index} data-turn-id={`turn-${index}`}>
              <p>{`Message ${index}`}</p>
            </article>
          );
        })}
      </div>
    </div>
  );
}

const mount = () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(<LongTranscript />));
  mounted = { root, host };

  return host;
};

const pressSelectAll = (target: EventTarget) =>
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true }),
    );
  });

describe("select all on a thread longer than the first window", () => {
  test("starts with the earliest turns unmounted", () => {
    const host = mount();

    expect(host.querySelector("[data-turn-id=turn-0]")).toBeNull();
  });

  test("selects and copies every turn, including the ones the window left out", () => {
    const host = mount();
    const last = host.querySelector("[data-turn-id=turn-25] p");
    window.getSelection()?.collapse(last?.firstChild ?? null, 2);
    pressSelectAll(document.body);
    const text = window.getSelection()?.toString() ?? "";

    for (let index = 0; index < TURNS; index += 1) {
      expect(text).toContain(`Message ${index}`);
    }
    expect(host.querySelectorAll("article[data-turn-id]")).toHaveLength(TURNS);
  });
});
