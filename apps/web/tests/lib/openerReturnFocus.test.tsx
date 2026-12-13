import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type HookModule = typeof import("../../src/lib/openerReturnFocus.ts");

let client: ClientModule;
let hook: HookModule;
let root: Root | null = null;
let latest: ReturnType<HookModule["useOpenerReturnFocus"]> | null = null;
let renders = 0;

beforeAll(async () => {
  GlobalRegistrator.register();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  client = await import("react-dom/client");
  hook = await import("../../src/lib/openerReturnFocus.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  latest = null;
  renders = 0;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Probe({ label }: { readonly label: string }) {
  renders += 1;
  latest = hook.useOpenerReturnFocus();

  return <button type="button">{label}</button>;
}

const mount = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Probe label="first" />));
  const first = latest;
  await act(async () => root?.render(<Probe label="second" />));

  return first;
};

const current = () => {
  if (latest === null) throw new Error("The probe never rendered");

  return latest;
};

describe("useOpenerReturnFocus", () => {
  test("keeps one set of focus handlers as its caller renders again", async () => {
    const first = await mount();
    if (first === null) throw new Error("The probe never rendered");

    expect(renders).toBe(2);
    expect(current()).toBe(first);
    expect(current().returnFocus).toBe(first.returnFocus);
  });

  test("returns focus to the control that opened the dialog", async () => {
    await mount();
    const opener = document.createElement("button");
    document.body.append(opener);
    current().rememberOpener(opener);

    expect(current().returnFocus.finalFocus()).toBe(opener);
  });
});
