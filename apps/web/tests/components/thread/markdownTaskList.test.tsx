import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MarkdownView } from "../../../src/components/thread/MarkdownView.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const ownCheckbox = (item: Element) =>
  [...item.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find(
    (box) => box.closest("li") === item,
  );

const renderItems = async (content: string, streaming = false) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<MarkdownView content={content} streaming={streaming} />));

  return [...container.querySelectorAll("li")].map((item) => {
    const box = ownCheckbox(item);
    const label =
      item.querySelector(":scope > div > :first-child")?.textContent ?? item.textContent;

    return {
      text: label?.trim(),
      checked: box === undefined ? null : box.checked,
      disabled: box?.disabled ?? null,
      bullet: !item.classList.contains("list-none"),
    };
  });
};

describe("MarkdownView task lists", () => {
  test("renders checked and open task items as disabled checkboxes without literal markers", async () => {
    expect(await renderItems("- [x] Finished task\n- [ ] Open task")).toEqual([
      { text: "Finished task", checked: true, disabled: true, bullet: false },
      { text: "Open task", checked: false, disabled: true, bullet: false },
    ]);
  });

  test("renders a nested task list under a task item", async () => {
    expect(await renderItems("- [ ] Parent task\n  - [x] Child task\n  - [ ] Other child")).toEqual(
      [
        { text: "Parent task", checked: false, disabled: true, bullet: false },
        { text: "Child task", checked: true, disabled: true, bullet: false },
        { text: "Other child", checked: false, disabled: true, bullet: false },
      ],
    );
  });

  test("keeps bullets on plain items mixed into a task list", async () => {
    expect(await renderItems("- [x] Done\n- Plain point\n- [ ] Todo")).toEqual([
      { text: "Done", checked: true, disabled: true, bullet: false },
      { text: "Plain point", checked: null, disabled: null, bullet: true },
      { text: "Todo", checked: false, disabled: true, bullet: false },
    ]);
  });

  test("strips the marker from loose task items whose label is a paragraph", async () => {
    expect(await renderItems("- [x] First loose\n\n- [ ] Second **loose**")).toEqual([
      { text: "First loose", checked: true, disabled: true, bullet: false },
      { text: "Second loose", checked: false, disabled: true, bullet: false },
    ]);
  });

  test("renders task checkboxes while the reply is still streaming", async () => {
    expect(
      await renderItems(
        "- [x] Done\n- [ ] Todo\n\nNext:\n\n- [x] Loose one\n\n- [ ] Loose two",
        true,
      ),
    ).toEqual([
      { text: "Done", checked: true, disabled: true, bullet: false },
      { text: "Todo", checked: false, disabled: true, bullet: false },
      { text: "Loose one", checked: true, disabled: true, bullet: false },
      { text: "Loose two", checked: false, disabled: true, bullet: false },
    ]);
  });

  test("leaves literal brackets alone outside a list item's leading marker", async () => {
    expect(await renderItems("- Check [x] later")).toEqual([
      { text: "Check [x] later", checked: null, disabled: null, bullet: true },
    ]);
  });
});
