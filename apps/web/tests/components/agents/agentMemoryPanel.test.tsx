import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { AgentMemory } from "@scuttle/contracts";
import { AgentId, AgentMemoryId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import {
  AgentMemoryPanel,
  filterMemories,
} from "../../../src/components/agents/AgentMemoryPanel.tsx";

type ClientModule = typeof import("react-dom/client");

const memory = (id: string, overrides: Partial<Omit<AgentMemory, "id">> = {}): AgentMemory => ({
  id: AgentMemoryId.make(id),
  agentId: AgentId.make("sivir-builder"),
  category: "fact",
  title: id,
  content: `${id} content`,
  pinned: false,
  source: "agent",
  hitCount: 0,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...overrides,
});

const deployTarget = memory("deploy", {
  title: "Deploy target",
  content: "Ship through the staging cluster",
  pinned: true,
  hitCount: 4,
});
const staleBranch = memory("stale", {
  title: "Test branch",
  content: "Use dogfood/scuttle-test-loop1 for experiments",
  category: "decision",
  hitCount: 1,
  updatedAt: "2026-12-02T00:00:00.000Z",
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

const renderPanel = async (
  memories: ReadonlyArray<AgentMemory>,
  handlers: {
    readonly onSetPinned?: (memory: AgentMemory, pinned: boolean) => Promise<unknown>;
    readonly onDelete?: (memory: AgentMemory) => Promise<unknown>;
  } = {},
) => {
  const onSetPinned = mock(handlers.onSetPinned ?? (async () => undefined));
  const onDelete = mock(handlers.onDelete ?? (async () => undefined));
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <AgentMemoryPanel memories={memories} onSetPinned={onSetPinned} onDelete={onDelete} />,
    );
  });
  return { container, onSetPinned, onDelete };
};

const button = (container: HTMLElement, label: string): HTMLButtonElement => {
  const match = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (match === null) throw new Error(`No button labelled "${label}" was rendered`);
  return match;
};

const rowTitles = (container: HTMLElement) =>
  [...container.querySelectorAll("li")].map((row) => row.querySelector("h3")?.textContent);

const search = async (container: HTMLElement, value: string) => {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Search memories"]');
  if (input === null) throw new Error("No search input was rendered");
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("AgentMemoryPanel", () => {
  test("shows an empty state when the bot has no memories", async () => {
    const { container } = await renderPanel([]);
    expect(container.textContent).toContain("No memories yet");
    expect(container.querySelector("input")).toBeNull();
    expect(container.querySelector("li")).toBeNull();
  });

  test("lists pinned memories first with their use count and category", async () => {
    const { container } = await renderPanel([staleBranch, deployTarget]);
    expect(rowTitles(container)).toEqual(["Deploy target", "Test branch"]);
    const [pinnedRow, looseRow] = container.querySelectorAll("li");
    expect(pinnedRow?.textContent).toContain("Deploy target");
    expect(pinnedRow?.textContent).toContain("Fact");
    expect(pinnedRow?.textContent).toContain("Used 4 times");
    expect(looseRow?.textContent).toContain("Decision");
    expect(looseRow?.textContent).toContain("Used once");
    expect(button(container, "Unpin Deploy target").getAttribute("aria-pressed")).toBe("true");
    expect(button(container, "Pin Test branch").getAttribute("aria-pressed")).toBe("false");
  });

  test("filters memories by title, content, or category as the user types", async () => {
    const { container } = await renderPanel([staleBranch, deployTarget]);
    await search(container, "scuttle-test");
    expect(rowTitles(container)).toEqual(["Test branch"]);
    await search(container, "FACT");
    expect(rowTitles(container)).toEqual(["Deploy target"]);
    await search(container, "nothing like this");
    expect(container.querySelector("li")).toBeNull();
    expect(container.textContent).toContain('No memories match "nothing like this"');
  });

  test("pins a memory immediately and persists it through the handler", async () => {
    let finish = () => {};
    const { container, onSetPinned } = await renderPanel([deployTarget, staleBranch], {
      onSetPinned: () => new Promise<void>((resolve) => (finish = resolve)),
    });
    await act(async () => button(container, "Pin Test branch").click());
    expect(onSetPinned).toHaveBeenCalledWith(staleBranch, true);
    expect(button(container, "Unpin Test branch").disabled).toBe(true);
    await act(async () => finish());
    expect(button(container, "Pin Test branch").disabled).toBe(false);
  });

  test("unpins a pinned memory through the handler", async () => {
    const { container, onSetPinned } = await renderPanel([deployTarget]);
    await act(async () => button(container, "Unpin Deploy target").click());
    expect(onSetPinned).toHaveBeenCalledWith(deployTarget, false);
  });

  test("hides a deleted memory immediately and restores it with an error when delete fails", async () => {
    let fail = (_error: Error) => {};
    const { container, onDelete } = await renderPanel([deployTarget, staleBranch], {
      onDelete: () => new Promise<void>((_resolve, reject) => (fail = reject)),
    });
    await act(async () => button(container, "Delete Test branch").click());
    expect(onDelete).toHaveBeenCalledWith(staleBranch);
    expect(rowTitles(container)).toEqual(["Deploy target"]);
    await act(async () => fail(new Error("server offline")));
    expect(rowTitles(container)).toEqual(["Deploy target", "Test branch"]);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("server offline");
  });
});

describe("long memory lists", () => {
  test("show the first rows until the rest are asked for", async () => {
    const many = Array.from({ length: 11 }, (_, index) => memory(`note-${index}`));
    const { container } = await renderPanel(many);
    expect(container.querySelectorAll("li")).toHaveLength(8);

    const more = [...container.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Show 3 more",
    );
    if (more === undefined) throw new Error("No button for the hidden rows");
    await act(async () => more.click());
    expect(container.querySelectorAll("li")).toHaveLength(11);
  });
});

describe("filterMemories", () => {
  test("returns every memory for a blank query", () => {
    expect(filterMemories([deployTarget, staleBranch], "   ")).toEqual([deployTarget, staleBranch]);
  });
});
