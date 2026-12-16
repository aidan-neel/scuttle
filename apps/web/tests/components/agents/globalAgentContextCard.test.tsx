import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Agent, UpdateAgentInput, UpdateGlobalAgentContextInput } from "@scuttle/contracts";
import type { AgentId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import { makeAgent, TEST_TIME } from "../../support/workspaceFixtures.ts";

type WorkspaceModule = typeof import("../../../src/lib/workspace.tsx");
type WorkspaceControllerModule = typeof import("../../../src/lib/workspaceController.ts");
type CardModule = typeof import("../../../src/components/agents/GlobalAgentContextCard.tsx");

const SIVI = makeAgent("sivi", "t-sivi", { name: "Sivi", useGlobalContext: false });

let client: typeof import("react-dom/client");
let workspace: WorkspaceModule;
let controllerModule: WorkspaceControllerModule;
let card: CardModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register({ settings: { device: { prefersReducedMotion: "reduce" } } });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  workspace = await import("../../../src/lib/workspace.tsx");
  controllerModule = await import("../../../src/lib/workspaceController.ts");
  card = await import("../../../src/components/agents/GlobalAgentContextCard.tsx");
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

function CardHost({ agentId }: { readonly agentId: string }) {
  const agent = workspace.useWorkspaceSelector((state) =>
    state.agents.find((candidate) => candidate.id === agentId),
  );
  return agent === undefined ? null : <card.GlobalAgentContextCard agent={agent} />;
}

const renderCard = async (
  initialContext: { readonly content: string; readonly updatedAt: string | null } = {
    content: "",
    updatedAt: null,
  },
  agent: Agent = SIVI,
) => {
  const base = controllerModule.createWorkspaceController({ kind: "local" });
  const store = base.store;
  store.dispatch({
    kind: "loaded",
    projects: [],
    threads: [],
    providers: [],
    agents: [agent],
    globalAgentContext: initialContext,
  });

  const updateAgent = mock(async (agentId: AgentId, input: UpdateAgentInput): Promise<Agent> => {
    const current = store.getState().agents.find((candidate) => candidate.id === agentId) ?? agent;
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

  const controller = {
    ...base,
    actions: { ...base.actions, updateAgent, updateGlobalAgentContext },
  };
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <workspace.WorkspaceBoundary controller={controller}>
        <CardHost agentId={agent.id} />
      </workspace.WorkspaceBoundary>,
    ),
  );

  return { container, store, updateAgent, updateGlobalAgentContext };
};

const contextSwitch = (container: HTMLElement): HTMLElement => {
  const match = container.querySelector<HTMLElement>(
    '[role="switch"][aria-label="Global Scuttle Context"]',
  );
  if (match === null) throw new Error("No Global Scuttle Context switch was rendered");
  return match;
};

const textareaOf = (container: HTMLElement): HTMLTextAreaElement => {
  const match = container.querySelector<HTMLTextAreaElement>("textarea");
  if (match === null) throw new Error("No shared context textarea was rendered");
  return match;
};

const typeInto = async (textarea: HTMLTextAreaElement, value: string) => {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const saveButton = (container: HTMLElement): HTMLButtonElement => {
  const match = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent === "Save context",
  );
  if (match === undefined) throw new Error("No Save context button was rendered");
  return match;
};

describe("GlobalAgentContextCard", () => {
  test("explains the shared file and toggles useGlobalContext", async () => {
    const { container, updateAgent } = await renderCard();
    expect(container.textContent).toContain(
      "Share one context file across opted-in agents so a single agent can coordinate them.",
    );
    const toggle = contextSwitch(container);
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    await act(async () => toggle.click());

    expect(updateAgent).toHaveBeenCalledWith(SIVI.id, { useGlobalContext: true });
    expect(contextSwitch(container).getAttribute("aria-checked")).toBe("true");
  });

  test("edits and saves the shared markdown file with a character counter", async () => {
    const { container, updateGlobalAgentContext } = await renderCard({
      content: "Initial plan",
      updatedAt: null,
    });
    expect(container.textContent).toContain("12 / 32,000");
    expect(container.textContent).toContain("Never saved");
    expect(saveButton(container).disabled).toBe(true);

    const nextContent = "Updated shared plan";
    await typeInto(textareaOf(container), nextContent);
    expect(container.textContent).toContain(
      `${nextContent.length.toLocaleString("en-US")} / 32,000`,
    );
    expect(saveButton(container).disabled).toBe(false);

    await act(async () => saveButton(container).click());

    expect(updateGlobalAgentContext).toHaveBeenCalledWith({
      content: nextContent,
      mode: "replace",
    });
    expect(textareaOf(container).value).toBe(nextContent);
    expect(saveButton(container).disabled).toBe(true);
    expect(container.textContent).toContain("Updated");
  });

  test("updates immediately when globalAgentContext.updated arrives", async () => {
    const { container, store } = await renderCard({ content: "Initial plan", updatedAt: null });
    expect(textareaOf(container).value).toBe("Initial plan");

    await act(async () => {
      store.dispatch({
        kind: "push",
        event: {
          kind: "globalAgentContext.updated",
          context: { content: "Written by another agent", updatedAt: TEST_TIME },
        },
      });
    });

    expect(textareaOf(container).value).toBe("Written by another agent");
    expect(container.textContent).toContain(
      `${"Written by another agent".length.toLocaleString("en-US")} / 32,000`,
    );
    expect(container.textContent).toContain("Updated");
  });
});
