import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { AgentMemory } from "@scuttle/contracts";
import { AgentId, AgentMemoryId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MemoriesSection } from "../../../src/components/agents/AgentMemoriesSection.tsx";

type ClientModule = typeof import("react-dom/client");

const deployTarget = (hitCount: number): AgentMemory => ({
  id: AgentMemoryId.make("deploy"),
  agentId: AgentId.make("sivir-builder"),
  category: "fact",
  title: "Deploy target",
  content: "Ship through the staging cluster",
  pinned: false,
  source: "agent",
  hitCount,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register({ settings: { device: { prefersReducedMotion: "reduce" } } });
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

const renderSection = async (
  memories: ReadonlyArray<AgentMemory> | undefined,
  onRefresh: () => Promise<unknown> = async () => undefined,
) => {
  const refresh = mock(onRefresh);
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  const render = (next: ReadonlyArray<AgentMemory> | undefined) =>
    act(async () => {
      root?.render(
        <MemoriesSection
          memories={next}
          onRefresh={refresh}
          onSetPinned={async () => undefined}
          onDelete={async () => undefined}
        />,
      );
    });
  await render(memories);
  return { container, refresh, render };
};

const toggle = (container: HTMLElement) => {
  const match = container.querySelector<HTMLButtonElement>("button[aria-expanded]");
  if (match === null) throw new Error("No Memories toggle was rendered");
  return match;
};

describe("MemoriesSection", () => {
  test("refreshes memories on open even when they were already loaded", async () => {
    const { container, refresh } = await renderSection([deployTarget(0)]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(toggle(container).textContent).toContain("1 memory");
    expect(toggle(container).disabled).toBe(false);
  });

  test("refreshes again on expand and shows the new hit count without collapsing", async () => {
    const { container, refresh, render } = await renderSection([deployTarget(0)]);
    await act(async () => toggle(container).click());
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(container.querySelector("li")?.textContent).toContain("fact · 0 hits");

    await render([deployTarget(1)]);
    expect(toggle(container).getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("li")?.textContent).toContain("fact · 1 hit ·");
  });

  test("shows the load error and stays disabled when the first load fails", async () => {
    const { container } = await renderSection(undefined, async () => {
      throw new Error("server offline");
    });
    expect(toggle(container).disabled).toBe(true);
    expect(toggle(container).textContent).toContain("server offline");
  });
});
