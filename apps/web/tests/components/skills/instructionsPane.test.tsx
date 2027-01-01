import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { UpdateGlobalAgentContextInput } from "@scuttle/contracts";
import { act, useState } from "react";
import type { InstructionDrafts } from "../../../src/components/skills/instructions/documents.ts";
import { InstructionsPane } from "../../../src/components/skills/instructions/InstructionsPane.tsx";
import { WorkspaceBoundary } from "../../../src/lib/workspace.tsx";
import { createWorkspaceController } from "../../../src/lib/workspaceController.ts";
import { makeProfile } from "../../support/agentStackFixtures.ts";
import {
  buttonByText,
  radioByText,
  renderComponent,
  requests,
  setRoutes,
  switchNamed,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const CLAUDE = makeProfile("claude");
const CODEX = makeProfile("codex", { content: "", customized: true });
const PROFILES = [
  CLAUDE,
  CODEX,
  makeProfile("antigravity"),
  makeProfile("muse"),
  makeProfile("opencode"),
];

let changes = 0;

const renderPane = async () => {
  const base = createWorkspaceController({ kind: "local" });
  base.store.dispatch({
    kind: "loaded",
    projects: [],
    threads: [],
    providers: [],
    agents: [],
    globalAgentContext: { content: "Shared rules", updatedAt: null },
  });
  const updateGlobalAgentContext = mock(async (input: UpdateGlobalAgentContextInput) => {
    const context = { content: input.content, updatedAt: "2026-12-16T00:00:00.000Z" };
    base.store.dispatch({ kind: "push", event: { kind: "globalAgentContext.updated", context } });
    return context;
  });
  const controller = { ...base, actions: { ...base.actions, updateGlobalAgentContext } };

  function Pane() {
    const [drafts, setDrafts] = useState<InstructionDrafts>({});
    return (
      <WorkspaceBoundary controller={controller}>
        <InstructionsPane
          drafts={drafts}
          onDraftsChange={setDrafts}
          onInstructionsChanged={() => {
            changes += 1;
          }}
        />
      </WorkspaceBoundary>
    );
  }
  const host = await renderComponent(Pane, "Standards");
  return { host, updateGlobalAgentContext };
};

const editorOf = (host: HTMLElement, label: string): HTMLTextAreaElement => {
  const editor = host.querySelector(`textarea[aria-label="${label}"]`);
  if (!(editor instanceof HTMLTextAreaElement)) throw new Error(`No ${label} editor.`);
  return editor;
};

const write = (editor: HTMLTextAreaElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      editor,
      text,
    );
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });

const click = (root: HTMLElement, text: string) =>
  act(async () => {
    const button = buttonByText(root, text);
    if (button === undefined) throw new Error(`No "${text}" button.`);
    button.click();
  });

const writes = () => requests.filter(({ method }) => method !== "GET");

describe("instructions pane", () => {
  beforeEach(() => {
    changes = 0;
    setRoutes({ "GET /api/model-instructions": { status: 200, body: PROFILES } });
  });

  test("edits the same shared standards that Settings does", async () => {
    const { host, updateGlobalAgentContext } = await renderPane();
    expect(editorOf(host, "Standards").value).toBe("Shared rules");
    expect(buttonByText(host, "Save")?.disabled).toBe(true);

    await write(editorOf(host, "Standards"), "New shared rules");
    expect(host.textContent).toContain("16 characters, about 4 tokens");
    await click(host, "Save");

    await waitForText(host, "Saved");
    expect(updateGlobalAgentContext).toHaveBeenCalledWith({
      content: "New shared rules",
      mode: "replace",
    });
    expect(writes()).toEqual([]);
    expect(changes).toBe(1);
  });

  test("turns one model's instructions on without touching the others", async () => {
    setRoutes({
      "GET /api/model-instructions": { status: 200, body: PROFILES },
      "PUT /api/model-instructions/claude": { status: 200, body: { ...CLAUDE, enabled: true } },
    });
    const { host } = await renderPane();
    await click(host, "Claude");

    await act(async () =>
      switchNamed(host, "Use Claude instructions")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      ),
    );

    await waitForText(host, "ClaudeOn");
    expect(writes()).toEqual([
      { url: "/api/model-instructions/claude", method: "PUT", body: { enabled: true } },
    ]);
    expect(host.textContent).toContain("CodexGPTOff");
  });

  test("keeps an unsaved edit while another document is open", async () => {
    const { host } = await renderPane();
    await click(host, "Claude");
    await write(editorOf(host, "Claude"), "Be brief");

    await click(host, "Standards");
    expect(buttonByText(host, "Claude")?.textContent).toContain("Unsaved changes");
    await click(host, "Claude");

    expect(editorOf(host, "Claude").value).toBe("Be brief");
    await click(host, "Discard");
    expect(editorOf(host, "Claude").value).toBe("claude starter");
  });

  test("loads the starter into an empty document as an unsaved edit", async () => {
    const { host } = await renderPane();
    await click(host, "Codex");

    await click(host, "Load starter");

    expect(editorOf(host, "Codex").value).toBe("codex starter");
    expect(host.textContent).toContain("Unsaved changes");
    expect(writes()).toEqual([]);
  });

  test("asks before it resets customized instructions", async () => {
    const custom = { ...CLAUDE, content: "Mine", customized: true };
    setRoutes({
      "GET /api/model-instructions": { status: 200, body: [custom, ...PROFILES.slice(1)] },
      "POST /api/model-instructions/claude/reset": { status: 200, body: CLAUDE },
    });
    const { host } = await renderPane();
    await click(host, "Claude");
    await click(host, "Reset to default");
    expect(document.body.textContent).toContain("Reset Claude instructions?");
    expect(writes()).toEqual([]);

    const dialog = document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
    if (dialog === null) throw new Error("The confirmation did not open.");
    await click(dialog, "Reset");

    await waitForText(host, "Starter");
    expect(editorOf(host, "Claude").value).toBe("claude starter");
  });

  test("keeps the text and says so when saving fails", async () => {
    setRoutes({
      "GET /api/model-instructions": { status: 200, body: PROFILES },
      "PUT /api/model-instructions/claude": { status: 500 },
    });
    const { host } = await renderPane();
    await click(host, "Claude");
    await write(editorOf(host, "Claude"), "Be brief");

    await click(host, "Save");

    for (let task = 0; task < 20 && host.querySelector('[role="alert"]') === null; task++) {
      await act(async () => {});
    }
    expect(host.querySelector('[role="alert"]')?.textContent).not.toBe("");
    expect(editorOf(host, "Claude").value).toBe("Be brief");
    expect(changes).toBe(0);
  });

  test("previews the unsaved Markdown", async () => {
    const { host } = await renderPane();
    await write(editorOf(host, "Standards"), "# Heading here");

    await act(async () => radioByText(host, "Preview")?.click());

    expect(host.querySelector("textarea")).toBeNull();
    await waitForText(host, "Heading here");
    expect(host.textContent).not.toContain("# Heading here");
  });
});
