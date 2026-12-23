import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type {
  Agent,
  AgentDetail,
  AgentMemory,
  CreateMemoryInput,
  UpdateAgentInput,
  UpdateGlobalAgentContextInput,
  UpdateMemoryInput,
} from "@scuttle/contracts";
import { AgentMemoryId, type AgentId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { makeAgent, makeDetail } from "../../support/workspaceFixtures.ts";

type WorkspaceModule = typeof import("../../../src/lib/workspace.tsx");
type ControllerModule = typeof import("../../../src/lib/workspaceController.ts");
type SectionModule = typeof import("../../../src/components/settings/ContextMemorySection.tsx");

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);

const SIVI = makeAgent("sivi", "t-sivi", { name: "Sivi", useGlobalContext: false });
const NOVA = makeAgent("nova", "t-nova", { name: "Nova" });
const EMPTY = makeAgent("empty", "t-empty", { name: "Empty" });

const memory = (
  id: string,
  agentId: AgentId,
  overrides: Partial<Omit<AgentMemory, "id" | "agentId">> = {},
): AgentMemory => ({
  id: AgentMemoryId.make(`mem-${id}`),
  agentId,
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

let originalIsoLayoutEffect: object;
let client: typeof import("react-dom/client");
let workspace: WorkspaceModule;
let controllerModule: ControllerModule;
let section: SectionModule;
let root: Root | null = null;

beforeAll(async () => {
  originalIsoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register({ settings: { device: { prefersReducedMotion: "reduce" } } });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  workspace = await import("../../../src/lib/workspace.tsx");
  controllerModule = await import("../../../src/lib/workspaceController.ts");
  section = await import("../../../src/components/settings/ContextMemorySection.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => originalIsoLayoutEffect);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

const renderSection = async (
  agents: ReadonlyArray<Agent> = [SIVI, NOVA],
  work: ReadonlyArray<{
    readonly agent: Agent;
    readonly memories: ReadonlyArray<AgentMemory>;
  }> = [],
) => {
  const base = controllerModule.createWorkspaceController({ kind: "local" });
  const store = base.store;
  store.dispatch({
    kind: "loaded",
    projects: [],
    threads: [],
    providers: [],
    agents,
    globalAgentContext: { content: "Initial plan", updatedAt: null },
  });
  for (const entry of work) {
    store.dispatch({
      kind: "agentDetailLoaded",
      detail: {
        agent: entry.agent,
        primaryThread: makeDetail(entry.agent.primaryThreadId),
        memories: entry.memories,
        issues: [],
        delegations: [],
        checkIns: [],
      },
    });
  }

  const updateAgent = mock(async (agentId: AgentId, input: UpdateAgentInput): Promise<Agent> => {
    const current = store.getState().agents.find((agent) => agent.id === agentId);
    if (current === undefined) throw new Error("Missing agent");
    const updated: Agent = {
      ...current,
      ...(input.useGlobalContext === undefined ? {} : { useGlobalContext: input.useGlobalContext }),
    };
    store.dispatch({ kind: "push", event: { kind: "agent.upserted", agent: updated } });
    return updated;
  });

  const updateGlobalAgentContext = mock(async (input: UpdateGlobalAgentContextInput) => {
    const context = { content: input.content, updatedAt: "2026-12-16T00:00:00.000Z" };
    store.dispatch({ kind: "push", event: { kind: "globalAgentContext.updated", context } });
    return context;
  });

  const searchMemories = mock(
    async (agentId: AgentId, _query: string) => store.getState().agentWork[agentId]?.memories ?? [],
  );

  const loadAgentDetail = mock(async (_agentId: AgentId): Promise<AgentDetail> => {
    throw new Error("Unexpected loadAgentDetail call");
  });

  const updateMemory = mock(
    async (
      agentId: AgentId,
      memoryId: AgentMemoryId,
      input: UpdateMemoryInput,
    ): Promise<AgentMemory> => {
      const existing = store
        .getState()
        .agentWork[agentId]?.memories.find((item) => item.id === memoryId);
      if (existing === undefined) throw new Error("Missing memory");
      const updated: AgentMemory = {
        ...existing,
        ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.content === undefined ? {} : { content: input.content }),
        ...(input.category === undefined ? {} : { category: input.category }),
      };
      store.dispatch({ kind: "push", event: { kind: "agent.memory.upserted", memory: updated } });
      return updated;
    },
  );

  const createMemory = mock(
    async (agentId: AgentId, input: CreateMemoryInput): Promise<AgentMemory> => {
      const created = memory("created", agentId, {
        category: input.category,
        title: input.title,
        content: input.content,
        source: "user",
      });
      store.dispatch({ kind: "push", event: { kind: "agent.memory.upserted", memory: created } });
      return created;
    },
  );

  const deleteMemory = mock(async (agentId: AgentId, memoryId: AgentMemoryId) => {
    store.dispatch({ kind: "push", event: { kind: "agent.memory.deleted", agentId, memoryId } });
  });

  const controller = {
    ...base,
    actions: {
      ...base.actions,
      updateAgent,
      updateGlobalAgentContext,
      searchMemories,
      loadAgentDetail,
      createMemory,
      updateMemory,
      deleteMemory,
    },
  };
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <workspace.WorkspaceBoundary controller={controller}>
        <section.ContextMemorySection />
      </workspace.WorkspaceBoundary>,
    ),
  );
  await settle();

  return {
    container,
    store,
    updateAgent,
    updateGlobalAgentContext,
    searchMemories,
    createMemory,
    updateMemory,
    deleteMemory,
  };
};

const contextSwitch = (container: HTMLElement, name: string): HTMLElement => {
  const match = container.querySelector<HTMLElement>(
    `[role="switch"][aria-label="Global Scuttle Context for ${name}"]`,
  );
  if (match === null) throw new Error(`No Global Scuttle Context switch for ${name}`);
  return match;
};

const textareaOf = (container: HTMLElement): HTMLTextAreaElement => {
  const match = container.querySelector<HTMLTextAreaElement>("textarea");
  if (match === null) throw new Error("No shared context textarea was rendered");
  return match;
};

const typeInto = async (field: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  const { prototype } = field instanceof HTMLInputElement ? HTMLInputElement : HTMLTextAreaElement;
  const setValue = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  await act(async () => {
    setValue?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const labelled = <Field extends HTMLElement>(
  container: HTMLElement,
  label: string,
  type: new () => Field,
): Field => {
  const match = container.querySelector(`[aria-label="${label}"]`);
  if (!(match instanceof type)) throw new Error(`No field labelled "${label}" was rendered`);
  return match;
};

const buttonNamed = (container: HTMLElement, name: string): HTMLButtonElement => {
  const match = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent === name,
  );
  if (match === undefined) throw new Error(`No "${name}" button was rendered`);
  return match;
};

const pickAgent = async (container: HTMLElement, name: string) => {
  const trigger = container.querySelector<HTMLElement>('[aria-label^="Show memories from"]');
  if (trigger === null) throw new Error("No agent filter was rendered");
  await act(async () => trigger.click());
  await settle();
  const option = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
    (item) => item.textContent?.includes(name),
  );
  if (option === undefined) throw new Error(`No "${name}" option in the agent filter`);
  await act(async () => option.click());
  await settle();
};

const ariaButton = (container: HTMLElement, label: string): HTMLButtonElement => {
  const match = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (match === null) throw new Error(`No button labelled "${label}" was rendered`);
  return match;
};

describe("ContextMemorySection", () => {
  test("saves Global Scuttle Context and toggles per-agent access", async () => {
    const { container, updateAgent, updateGlobalAgentContext } = await renderSection();
    expect(container.textContent).toContain("Global Scuttle Context");
    expect(container.textContent).toContain(
      "Shared Markdown included in every agent’s turns by default.",
    );
    expect(textareaOf(container).value).toBe("Initial plan");
    expect(container.textContent).toContain("12 / 32,000");
    expect(container.textContent).toContain("Never saved");
    expect(buttonNamed(container, "Save context").disabled).toBe(true);

    const nextContent = "Updated shared plan";
    await typeInto(textareaOf(container), nextContent);
    expect(container.textContent).toContain(
      `${nextContent.length.toLocaleString("en-US")} / 32,000`,
    );
    expect(buttonNamed(container, "Save context").disabled).toBe(false);

    await act(async () => buttonNamed(container, "Save context").click());
    await settle();
    expect(updateGlobalAgentContext).toHaveBeenCalledWith({
      content: nextContent,
      mode: "replace",
    });
    expect(textareaOf(container).value).toBe(nextContent);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved");
    expect(container.textContent).toContain("Updated");

    expect(contextSwitch(container, "Sivi").getAttribute("aria-checked")).toBe("false");
    expect(contextSwitch(container, "Nova").getAttribute("aria-checked")).toBe("true");

    await act(async () => contextSwitch(container, "Sivi").click());
    await settle();
    expect(updateAgent).toHaveBeenCalledWith(SIVI.id, { useGlobalContext: true });
    expect(contextSwitch(container, "Sivi").getAttribute("aria-checked")).toBe("true");
  });

  test("lists, filters, pins, and deletes agent memories", async () => {
    const deploy = memory("deploy", SIVI.id, {
      title: "Deploy target",
      content: "Ship through staging",
      category: "decision",
      hitCount: 3,
    });
    const build = memory("build", NOVA.id, {
      title: "Build command",
      content: "Run bun test",
      pinned: true,
      hitCount: 1,
    });
    const { container, searchMemories, updateMemory, deleteMemory } = await renderSection(
      [SIVI, NOVA],
      [
        { agent: SIVI, memories: [deploy] },
        { agent: NOVA, memories: [build] },
      ],
    );
    await settle();

    expect(searchMemories).toHaveBeenCalledWith(SIVI.id, "");
    expect(searchMemories).toHaveBeenCalledWith(NOVA.id, "");
    expect(container.textContent).toContain("Deploy target");
    expect(container.textContent).toContain("Build command");
    const rows = [...container.querySelectorAll("li")];
    expect(rows.find((row) => row.textContent?.includes("Deploy target"))?.textContent).toContain(
      "Decision",
    );
    expect(rows.find((row) => row.textContent?.includes("Deploy target"))?.textContent).toContain(
      "Sivi",
    );
    expect(rows.find((row) => row.textContent?.includes("Build command"))?.textContent).toContain(
      "Nova",
    );

    await pickAgent(container, "Sivi");
    expect(searchMemories).toHaveBeenLastCalledWith(SIVI.id, "");
    expect(container.textContent).toContain("Deploy target");
    expect(container.textContent).not.toContain("Build command");

    await act(async () => ariaButton(container, "Pin Deploy target").click());
    await settle();
    expect(updateMemory).toHaveBeenCalledWith(SIVI.id, deploy.id, { pinned: true });
    expect(ariaButton(container, "Unpin Deploy target").getAttribute("aria-pressed")).toBe("true");

    await act(async () => ariaButton(container, "Delete Deploy target").click());
    await settle();
    expect(deleteMemory).toHaveBeenCalledWith(SIVI.id, deploy.id);
    expect(container.textContent).not.toContain("Deploy target");
    expect(container.textContent).toContain("No memories yet");
  });

  test("discards an unsaved edit and keeps the saved content", async () => {
    const { container, updateGlobalAgentContext } = await renderSection();
    await typeInto(textareaOf(container), "Half a thought");
    expect(container.textContent).toContain("Unsaved changes");

    await act(async () => buttonNamed(container, "Discard").click());
    expect(textareaOf(container).value).toBe("Initial plan");
    expect(buttonNamed(container, "Save context").disabled).toBe(true);
    expect(updateGlobalAgentContext).not.toHaveBeenCalled();
  });

  test("adds a memory to the picked agent", async () => {
    const { container, createMemory } = await renderSection(
      [NOVA],
      [{ agent: NOVA, memories: [] }],
    );
    await act(async () => buttonNamed(container, "Add memory").click());
    expect(buttonNamed(container, "Add").disabled).toBe(true);

    await typeInto(labelled(container, "Memory title", HTMLInputElement), " Release day ");
    await typeInto(labelled(container, "Memory", HTMLTextAreaElement), "Ship on Thursdays");
    await act(async () => buttonNamed(container, "Add").click());
    await settle();

    expect(createMemory).toHaveBeenCalledWith(NOVA.id, {
      category: "fact",
      title: "Release day",
      content: "Ship on Thursdays",
      source: "user",
    });
    expect(container.querySelector("li h3")?.textContent).toBe("Release day");
  });

  test("shows a clean empty state when agents have no memories", async () => {
    const { container } = await renderSection([EMPTY], [{ agent: EMPTY, memories: [] }]);
    await settle();
    expect(container.textContent).toContain("No memories yet");
    expect(container.textContent).toContain("Agents save what they learn as they work.");
  });

  test("keeps the agent filter and Add memory together above an empty card", async () => {
    const { container } = await renderSection(
      [SIVI, NOVA],
      [
        { agent: SIVI, memories: [] },
        { agent: NOVA, memories: [] },
      ],
    );

    const filter = container.querySelector('[aria-label^="Show memories from"]');

    expect(container.textContent).toContain("No memories yet");
    expect(filter?.parentElement).toBe(buttonNamed(container, "Add memory").parentElement);
  });

  test("hides the agent filter when there is only one agent", async () => {
    const { container } = await renderSection([SIVI], [{ agent: SIVI, memories: [] }]);

    expect(container.querySelector('[aria-label^="Show memories from"]')).toBeNull();
    expect(buttonNamed(container, "Add memory").disabled).toBe(false);
  });
});
