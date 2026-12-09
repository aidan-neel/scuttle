import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";

let React: typeof import("react");
let client: typeof import("react-dom/client");
let preloadableLazy: typeof import("../../../src/components/ui/preloadableLazy.ts").preloadableLazy;
let root: Root | null = null;
let container: HTMLElement;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  React = await import("react");
  client = await import("react-dom/client");
  ({ preloadableLazy } = await import("../../../src/components/ui/preloadableLazy.ts"));
});

afterEach(async () => {
  await React.act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const Greeting = ({ name }: { readonly name: string }) => <p>Hello {name}</p>;

const renderSync = (node: ReactNode) => {
  container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  React.act(() => root?.render(<React.Suspense fallback={<p>Loading</p>}>{node}</React.Suspense>));
};

describe("preloadableLazy", () => {
  test("a preloaded component renders in the first commit, with no fallback frame", async () => {
    let loads = 0;
    const Lazy = preloadableLazy(async () => {
      loads += 1;
      return Greeting;
    });
    await Lazy.preload();
    renderSync(<Lazy name="Ada" />);

    expect(container.textContent).toBe("Hello Ada");
    expect(loads).toBe(1);
  });

  test("an unpreloaded component suspends first, then renders, and loads its chunk once", async () => {
    let loads = 0;
    const Lazy = preloadableLazy(async () => {
      loads += 1;
      return Greeting;
    });
    renderSync(<Lazy name="Ada" />);
    expect(container.textContent).toBe("Loading");

    await React.act(async () => Lazy.preload());
    expect(container.textContent).toBe("Hello Ada");
    expect(loads).toBe(1);
  });

  test("a failed load can be retried by preloading again", async () => {
    let fail = true;
    const Lazy = preloadableLazy(async () => {
      if (fail) throw new Error("chunk 503");
      return Greeting;
    });
    await Lazy.preload();
    fail = false;
    await Lazy.preload();
    renderSync(<Lazy name="Ada" />);

    expect(container.textContent).toBe("Hello Ada");
  });
});
