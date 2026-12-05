import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type SearchModule = typeof import("../../../src/components/issues/HeaderSearch.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let searchModule: SearchModule;
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  searchModule = await import("../../../src/components/issues/HeaderSearch.tsx");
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
});

const render = async () => {
  const { HeaderSearch } = searchModule;
  const seen: string[] = [];
  function Harness() {
    const [query, setQuery] = useState("");
    seen.push(query);
    return <HeaderSearch value={query} onChange={setQuery} label="Search pull requests" />;
  }
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<Harness />);
  });
  const toggle = host.querySelector<HTMLButtonElement>("button[aria-label='Search pull requests']");
  if (toggle === null) throw new Error("HeaderSearch did not render its Search toggle");
  await act(async () => toggle.click());
  const input = host.querySelector("input");
  if (input === null) throw new Error("HeaderSearch did not open its input");

  return { host, input, lastQuery: () => seen.at(-1) };
};

const searchToggle = (host: HTMLElement) =>
  host.querySelector("button[aria-label='Search pull requests']");

describe("HeaderSearch", () => {
  test("Escape closes the field, clears the query, and focuses the Search toggle", async () => {
    const { host, input, lastQuery } = await render();
    expect(document.activeElement).toBe(input);

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(host.querySelector("input")).toBeNull();
    expect(lastQuery()).toBe("");
    expect(document.activeElement).toBe(searchToggle(host));
  });

  test("the Clear button also returns focus to the Search toggle", async () => {
    const { host } = await render();
    const clear = host.querySelector<HTMLButtonElement>("button[aria-label='Clear search']");

    await act(async () => clear?.click());

    expect(document.activeElement).toBe(searchToggle(host));
  });
});
