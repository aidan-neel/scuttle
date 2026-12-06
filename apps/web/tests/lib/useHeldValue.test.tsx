import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type HookModule = typeof import("../../src/lib/useHeldValue.ts");

const HOLD_MS = 40;

let client: ClientModule;
let hook: HookModule;
let root: Root | null = null;
let host: HTMLElement;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  hook = await import("../../src/lib/useHeldValue.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

function Shown({ value, holdMs }: { readonly value: string; readonly holdMs: number }) {
  return <p>{hook.useHeldValue(value, value, holdMs)}</p>;
}

const render = async (value: string, holdMs: number) => {
  if (root === null) {
    host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const current = root;
  await act(async () => current.render(<Shown value={value} holdMs={holdMs} />));
  return host.textContent;
};

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

describe("useHeldValue", () => {
  test("shows a new value at once when it has no hold", async () => {
    await render("reply", 0);
    expect(await render("other reply", 0)).toBe("other reply");
  });

  test("keeps the last value until the new one has held for the hold time", async () => {
    await render("reply", 0);
    expect(await render("work", HOLD_MS)).toBe("reply");
    await wait(HOLD_MS * 2);
    expect(host.textContent).toBe("work");
  });

  test("never shows a held value that goes away before the hold ends", async () => {
    await render("reply", 0);
    expect(await render("work", HOLD_MS)).toBe("reply");
    expect(await render("next reply", 0)).toBe("next reply");
    await wait(HOLD_MS * 2);
    expect(host.textContent).toBe("next reply");
  });

  test("restarts the hold when the held value comes back later", async () => {
    await render("reply", 0);
    await render("work", HOLD_MS);
    await render("reply", 0);
    expect(await render("work", HOLD_MS)).toBe("reply");
    await wait(HOLD_MS * 2);
    expect(host.textContent).toBe("work");
  });
});
