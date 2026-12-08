import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act, type ComponentType, useState } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type LazyMountModule = typeof import("../../../src/components/ui/LazyMount.tsx");
type RetryableLazyModule = typeof import("../../../src/lib/retryableLazy.ts");

let client: ClientModule;
let LazyMount: LazyMountModule["LazyMount"];
let retryableLazy: RetryableLazyModule["retryableLazy"];
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  ({ LazyMount } = await import("../../../src/components/ui/LazyMount.tsx"));
  ({ retryableLazy } = await import("../../../src/lib/retryableLazy.ts"));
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

interface DialogProps {
  readonly open: boolean;
}

function SearchDialog({ open }: DialogProps) {
  return open ? <div role="dialog">Search</div> : null;
}

/** A chunk loader whose every import waits for the test to resolve or reject it. */
const manualChunk = () => {
  const imports: Array<{
    readonly resolve: (component: ComponentType<DialogProps>) => void;
    readonly reject: (error: Error) => void;
  }> = [];
  const load = mock(
    () =>
      new Promise<ComponentType<DialogProps>>((resolve, reject) =>
        imports.push({ resolve, reject }),
      ),
  );
  return { imports, load, Lazy: retryableLazy(load) };
};

function Workspace({ Lazy }: { readonly Lazy: ComponentType<DialogProps> }) {
  const [open, setOpen] = useState(false);
  const [clicks, setClicks] = useState(0);

  return (
    <>
      <button type="button" onClick={() => setClicks((count) => count + 1)}>
        Composer {clicks}
      </button>
      <button type="button" onClick={() => setOpen(true)}>
        Open search
      </button>
      <output>{open ? "open" : "closed"}</output>
      <LazyMount when={open} onDismiss={() => setOpen(false)}>
        <Lazy open={open} />
      </LazyMount>
    </>
  );
}

const render = async (Lazy: ComponentType<DialogProps>) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Workspace Lazy={Lazy} />));
};

const button = (label: string) => {
  const found = [...document.querySelectorAll("button")].find((element) =>
    element.textContent?.startsWith(label),
  );
  if (found === undefined) throw new Error(`Expected a "${label}" button to be rendered`);

  return found;
};

const click = (label: string) => act(async () => button(label).click());
const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const dialog = () => document.querySelector('[role="dialog"]');
const notice = () => document.querySelector('[role="alert"]');
const state = () => document.querySelector("output")?.textContent;

describe("LazyMount", () => {
  test("a rejected chunk stays local, keeps the workspace usable, and Retry loads it again", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const { imports, load, Lazy } = manualChunk();
    await render(Lazy);

    await click("Open search");
    await act(async () => imports[0]?.reject(new Error("503 Service Unavailable")));
    await flush();

    expect(notice()?.textContent).toContain("Couldn’t load this view");
    expect(dialog()).toBeNull();
    await click("Composer");
    expect(button("Composer").textContent).toBe("Composer 1");

    await click("Retry");
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => imports[1]?.resolve(SearchDialog));
    await flush();

    expect(notice()).toBeNull();
    expect(dialog()?.textContent).toBe("Search");
    quiet.mockRestore();
  });

  test("Close on a failed chunk closes the owner, and reopening imports the chunk afresh", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const { imports, load, Lazy } = manualChunk();
    await render(Lazy);

    await click("Open search");
    await act(async () => imports[0]?.reject(new Error("offline")));
    await flush();
    await click("Close");

    expect(state()).toBe("closed");
    expect(notice()).toBeNull();

    await click("Open search");
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => imports[1]?.resolve(SearchDialog));
    await flush();
    expect(dialog()?.textContent).toBe("Search");
    quiet.mockRestore();
  });

  test("Escape while the chunk is loading cancels the open, so a late chunk never pops it open", async () => {
    const { imports, Lazy } = manualChunk();
    await render(Lazy);

    await click("Open search");
    expect(state()).toBe("open");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(state()).toBe("closed");

    await act(async () => imports[0]?.resolve(SearchDialog));
    await flush();

    expect(state()).toBe("closed");
    expect(dialog()).toBeNull();
  });

  test("Escape after the chunk loaded leaves the dialog's own handling alone", async () => {
    const { imports, Lazy } = manualChunk();
    await render(Lazy);

    await click("Open search");
    await act(async () => imports[0]?.resolve(SearchDialog));
    await flush();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(state()).toBe("open");
    expect(dialog()?.textContent).toBe("Search");
  });
});
