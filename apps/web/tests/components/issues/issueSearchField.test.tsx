import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { IssueSearchField } from "../../../src/components/issues/IssueSearchField.tsx";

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

const render = async () => {
  let closed = 0;
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(
      <IssueSearchField value="zzqx" onChange={() => undefined} onClose={() => closed++} />,
    ),
  );
  const input = host.querySelector("input");
  if (input === null) throw new Error("IssueSearchField did not render an input");

  return { input, closeCount: () => closed };
};

describe("IssueSearchField", () => {
  test("names the input and turns off autocorrect, autocapitalize, autocomplete, and spellcheck", async () => {
    const { input } = await render();

    expect(input.getAttribute("type")).toBe("text");
    expect(input.getAttribute("aria-label")).toBe("Search issues");
    expect(input.getAttribute("autocorrect")).toBe("off");
    expect(input.getAttribute("autocapitalize")).toBe("off");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
  });

  test("closes the search when Escape is pressed in the input", async () => {
    const { input, closeCount } = await render();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(closeCount()).toBe(1);
  });
});
