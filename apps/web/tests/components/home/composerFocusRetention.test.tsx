import { describe, expect, test } from "bun:test";
import { act, useRef, useState } from "react";
import { useComposerFocusRetention } from "../../../src/components/home/useComposerFocusRetention.ts";
import { Picker } from "../../../src/components/ui/Picker.tsx";
import { ComposerEditorContext } from "../../../src/lib/composerFocus.ts";
import {
  nextTask,
  renderComponent,
  useCloudSettingsHarness,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const composer = (id: string) => document.getElementById(id);

function View({ composerId }: { readonly composerId: string }) {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  useComposerFocusRetention(composerId, canvasRef);

  return (
    <>
      <div ref={canvasRef} data-testid="canvas">
        <div data-testid="gap">
          <p data-testid="prose">Some transcript text</p>
          <button type="button">Copy</button>
        </div>
      </div>
      <input aria-label="Search" />
      <div id={composerId} tabIndex={-1} contentEditable suppressContentEditableWarning />
    </>
  );
}

function Switcher() {
  const [threadId, setThreadId] = useState("one");

  return (
    <>
      <button type="button" onClick={() => setThreadId("two")}>
        Open thread two
      </button>
      <View key={threadId} composerId={`composer-${threadId}`} />
    </>
  );
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

const press = (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(event);
};

const clickOn = async (element: HTMLElement | null) => {
  await act(async () => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
};

const blur = () => (document.activeElement as HTMLElement | null)?.blur();

describe("composer focus retention", () => {
  test("focuses the composer when a conversation opens and again on a thread switch", async () => {
    const host = await renderComponent(Switcher, "Open thread two");
    expect(document.activeElement).toBe(composer("composer-one"));

    const open = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Open thread two",
    );
    await act(async () => open?.click());

    expect(document.activeElement).toBe(composer("composer-two"));
  });

  test("a control the reader reached by keyboard keeps focus when a view opens", async () => {
    const host = await renderComponent(Switcher, "Open thread two");
    const open = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Open thread two",
    );
    await act(async () => open?.focus());
    await act(async () => open?.click());

    expect(document.activeElement).toBe(open ?? null);
  });

  test("leaves focus in a field a reader is already typing in", async () => {
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    await renderComponent(() => <View composerId="composer-a" />, "Copy");

    expect(document.activeElement).toBe(input);
  });

  test("clicking out of the composer onto empty canvas space leaves it blurred", async () => {
    await renderComponent(() => <View composerId="composer-a" />, "Copy");
    composer("composer-a")?.focus();
    expect(document.activeElement).toBe(composer("composer-a"));

    blur();
    await clickOn(byTestId("gap"));

    expect(document.activeElement).toBe(document.body);
  });

  test("a press on text or a control never takes focus", async () => {
    await renderComponent(() => <View composerId="composer-a" />, "Copy");
    blur();
    await clickOn(byTestId("prose"));
    await clickOn(byTestId("gap")?.querySelector("button") ?? null);
    await clickOn(byTestId("gap"));

    expect(document.activeElement).toBe(document.body);
  });

  test("typing a printable key or pasting with nothing focused moves into the composer", async () => {
    await renderComponent(() => <View composerId="composer-a" />, "Copy");
    blur();
    press("h");
    expect(document.activeElement).toBe(composer("composer-a"));

    blur();
    press("v", { ctrlKey: true });
    expect(document.activeElement).toBe(composer("composer-a"));
  });

  test("typing never moves focus while a question holds the composer", async () => {
    await renderComponent(() => <View composerId="composer-a" />, "Copy");
    composer("composer-a")?.setAttribute("inert", "");
    blur();
    press("2");

    expect(document.activeElement).toBe(document.body);
  });

  test("typing in the composer runs no page-wide overlay lookup", async () => {
    await renderComponent(() => <View composerId="composer-a" />, "Copy");
    expect(document.activeElement).toBe(composer("composer-a"));

    const original: typeof document.querySelector = document.querySelector.bind(document);
    let lookups = 0;
    function counted<E extends Element = Element>(selectors: string): E | null {
      lookups += 1;
      return original<E>(selectors);
    }
    document.querySelector = counted;
    try {
      for (const key of ["h", "i", "j"]) {
        await act(async () => press(key));
      }
    } finally {
      document.querySelector = original;
    }

    expect(lookups).toBe(0);
  });

  test("typing never leaves a field, a focused button's Space, shortcuts, or an open dialog", async () => {
    const host = await renderComponent(() => <View composerId="composer-a" />, "Copy");
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search"]');
    search?.focus();
    press("h");
    expect(document.activeElement).toBe(search);

    const copy = byTestId("gap")?.querySelector("button") ?? null;
    copy?.focus();
    press(" ");
    press("Tab");
    press("Escape");
    press("/");
    press("k", { metaKey: true });
    expect(document.activeElement).toBe(copy);

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    blur();
    press("h");
    expect(document.activeElement).not.toBe(composer("composer-a"));
  });
});

describe("tray popups", () => {
  function Tray() {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const [value, setValue] = useState<"a" | "b">("a");

    return (
      <div data-composer="">
        <div ref={editorRef} aria-label="Draft" tabIndex={-1} contentEditable />
        <ComposerEditorContext
          value={{ element: editorRef, focus: () => editorRef.current?.focus() }}
        >
          <Picker
            label="Letter"
            value={value}
            onValueChange={setValue}
            options={[
              { value: "a", label: "Alpha" },
              { value: "b", label: "Bravo" },
            ]}
          />
        </ComposerEditorContext>
      </div>
    );
  }

  const pickBravo = async (click: (item: HTMLElement) => void) => {
    const host = await renderComponent(Tray, "Alpha");
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label^="Letter"]');
    await act(async () => trigger?.click());
    const bravo = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (item) => item.textContent?.includes("Bravo"),
    );
    await act(async () => bravo && click(bravo));
    for (let task = 0; task < 5; task++) await nextTask();
    expect(trigger?.getAttribute("aria-label")).toBe("Letter: Bravo");

    return trigger;
  };

  test("a pointer pick in a tray picker hands focus back to the draft", async () => {
    await pickBravo((item) => {
      const pointer = { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 };
      item.dispatchEvent(new PointerEvent("pointerdown", pointer));
      item.dispatchEvent(new MouseEvent("mousedown", { ...pointer, detail: 1 }));
      item.dispatchEvent(new PointerEvent("pointerup", pointer));
      item.dispatchEvent(new MouseEvent("mouseup", { ...pointer, detail: 1 }));
      item.dispatchEvent(new MouseEvent("click", { ...pointer, detail: 1 }));
    });

    expect(document.activeElement?.getAttribute("aria-label")).toBe("Draft");
  });

  test("a keyboard pick in a tray picker keeps focus on its trigger", async () => {
    const trigger = await pickBravo((item) => item.click());

    expect(document.activeElement).toBe(trigger ?? null);
  });
});
