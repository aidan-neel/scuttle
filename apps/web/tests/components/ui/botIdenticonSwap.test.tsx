import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { BotMood } from "../../../src/lib/botMood.ts";

type ClientModule = typeof import("react-dom/client");
type IdenticonModule = typeof import("../../../src/components/ui/BotIdenticon.tsx");

let client: ClientModule;
let identicon: IdenticonModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  identicon = await import("../../../src/components/ui/BotIdenticon.tsx");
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

const render = async (mood: BotMood) => {
  const { BotIdenticon } = identicon;
  if (root === null) {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
  }
  const current = root;
  await act(async () => {
    current.render(
      <BotIdenticon avatar={{ shape: "orb", color: "blue" }} size="md" mood={mood} still />,
    );
  });

  return document.querySelector<HTMLElement>(".bot-identicon");
};

describe("BotIdenticon mood swaps", () => {
  test("mounts still in its first mood, with no swap blink", async () => {
    const face = await render("error");

    expect(face?.dataset.mood).toBe("error");
    expect(face?.hasAttribute("data-swapped")).toBe(false);
  });

  test("marks the face swapped and remounts its eyes when the mood changes", async () => {
    const before = (await render("thinking"))?.querySelector(".bi-eyes");
    const face = await render("working");
    const after = face?.querySelector(".bi-eyes");

    expect(face?.dataset.mood).toBe("working");
    expect(face?.hasAttribute("data-swapped")).toBe(true);
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
  });

  test("shows a done face when busy work settles, but not when an ask or error clears", async () => {
    for (const busy of ["thinking", "working", "streaming", "compacting"] as const) {
      await render(busy);
      expect((await render("idle"))?.dataset.mood).toBe("happy");
      await act(async () => root?.unmount());
      root = null;
    }
    for (const calm of ["waiting", "error", "offline"] as const) {
      await render(calm);
      expect((await render("idle"))?.dataset.mood).toBe("idle");
      await act(async () => root?.unmount());
      root = null;
    }
  });
});
