import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { installWindowDragGuard } from "../../src/lib/desktopWindowDrag.ts";

beforeAll(() => GlobalRegistrator.register());

afterAll(() => GlobalRegistrator.unregister());

let cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
  document.body.replaceChildren();
});

const setup = () => {
  const header = document.createElement("header");
  header.className = "desktop-drag";
  const tab = document.createElement("button");
  tab.className = "desktop-no-drag";
  header.append(tab);
  const transcript = document.createElement("div");
  document.body.append(header, transcript);

  let ended = 0;
  const pressesSeenByDocument: number[] = [];
  const recordPress = (event: MouseEvent) => pressesSeenByDocument.push(event.button);
  document.addEventListener("mousedown", recordPress);
  const uninstall = installWindowDragGuard({
    endWindowMove: () => {
      ended += 1;
      return Promise.resolve();
    },
  });
  cleanups.push(uninstall, () => document.removeEventListener("mousedown", recordPress));

  return { tab, header, transcript, pressesSeenByDocument, ended: () => ended };
};

const press = (target: Element, button: number) =>
  target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button }));

describe("installWindowDragGuard", () => {
  it("keeps a middle or right press in a drag region from reaching the document's window-move listener", () => {
    const { tab, header, pressesSeenByDocument } = setup();

    press(tab, 1);
    press(header, 2);

    expect(pressesSeenByDocument).toEqual([]);
  });

  it("still lets a primary press in a drag region start a window move", () => {
    const { header, pressesSeenByDocument } = setup();

    press(header, 0);

    expect(pressesSeenByDocument).toEqual([0]);
  });

  it("leaves non-primary presses outside drag regions alone", () => {
    const { transcript, pressesSeenByDocument } = setup();

    press(transcript, 1);

    expect(pressesSeenByDocument).toEqual([1]);
  });

  it("still delivers a middle press to handlers on the tab itself", () => {
    const { tab } = setup();
    const seen: number[] = [];
    tab.addEventListener("mousedown", (event) => seen.push(event.button));

    press(tab, 1);

    expect(seen).toEqual([1]);
  });

  it("ends any window move on a mouseup of any button and when the window loses focus", () => {
    const { tab, ended } = setup();

    tab.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 1 }));
    tab.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    window.dispatchEvent(new Event("blur"));

    expect(ended()).toBe(3);
  });

  it("stops guarding once uninstalled", () => {
    const { tab, pressesSeenByDocument } = setup();
    for (const cleanup of cleanups) cleanup();
    document.addEventListener("mousedown", (event) => pressesSeenByDocument.push(event.button), {
      once: true,
    });

    press(tab, 1);

    expect(pressesSeenByDocument).toEqual([1]);
  });
});
