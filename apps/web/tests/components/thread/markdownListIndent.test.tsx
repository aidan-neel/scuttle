import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MarkdownView } from "../../../src/components/thread/MarkdownView.tsx";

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
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `${index + 1}. Step ${index + 1}`).join("\n");

const renderLists = async (content: string) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<MarkdownView content={content} />));

  return [...container.querySelectorAll("ol, ul")].map((list) => ({
    tag: list.tagName.toLowerCase(),
    items: list.children.length,
    indent: [...list.classList].filter((name) => name.startsWith("pl-")),
  }));
};

describe("MarkdownView list indent", () => {
  test("keeps one marker gutter for an ordered list from nine items to ten", async () => {
    const [nine] = await renderLists(numbered(9));
    const [ten] = await renderLists(numbered(10));

    expect(nine?.indent).toEqual(["pl-[1.375rem]"]);
    expect(ten?.indent).toEqual(nine?.indent);
  });

  test("keeps the ordered list's gutter when a streamed list grows past nine items", async () => {
    const [ten] = await renderLists(numbered(12));

    expect(ten).toEqual({ tag: "ol", items: 12, indent: ["pl-[1.375rem]"] });
  });

  test("widens an ordered list's indent once its markers reach three digits", async () => {
    expect(await renderLists(numbered(105))).toEqual([{ tag: "ol", items: 105, indent: ["pl-9"] }]);
  });

  test("widens an ordered list's indent when its last marker reaches three digits", async () => {
    const shifted = numbered(2)
      .replace("1. Step 1", "99. Step 99")
      .replace("2. Step 2", "100. Step 100");

    expect(await renderLists(shifted)).toEqual([{ tag: "ol", items: 2, indent: ["pl-9"] }]);
  });

  test("keeps the narrow indent for bulleted lists", async () => {
    const bullets = Array.from({ length: 12 }, (_, index) => `- Point ${index + 1}`).join("\n");

    expect(await renderLists(bullets)).toEqual([{ tag: "ul", items: 12, indent: ["pl-5"] }]);
  });

  test("sizes a nested list's indent by its own items, not its parent's", async () => {
    const nested = numbered(105).replace(
      "105. Step 105",
      "105. Step 105\n     1. Sub one\n     2. Sub two",
    );

    expect(await renderLists(nested)).toEqual([
      { tag: "ol", items: 105, indent: ["pl-9"] },
      { tag: "ol", items: 2, indent: ["pl-[1.375rem]"] },
    ]);
  });
});
