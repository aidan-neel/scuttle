import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { DirectoryEntry, DirectoryListing, Thread } from "@scuttle/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { $getSelection, $isRangeSelection, createEditor, type LexicalEditor } from "lexical";
import { act } from "react";
import type { Root } from "react-dom/client";
import { ComposerEmbedNode } from "../../../src/components/home/ComposerEmbedNode.tsx";
import {
  $readSnapshot,
  type EditorCaret,
  $replaceRangeWithEmbed,
  $setComposerPlainText,
} from "../../../src/components/home/ComposerLexicalPlugins.tsx";
import { flattenSections } from "../../../src/components/home/ComposerPalette.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";
import {
  installPaletteProbe,
  type PaletteState,
  removePaletteProbe,
  shownPalette,
  usePaletteProbe,
} from "../../support/paletteProbe.tsx";
import { clearFolderListings } from "../../../src/components/home/useFolderListings.ts";

type ClientModule = typeof import("react-dom/client");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROOT = "/repo";

const file = (name: string): DirectoryEntry => ({
  name,
  path: `${ROOT}/${name}`,
  isGitRepo: false,
  kind: "file",
});

const AGENTS = [
  makeAgent("sivir", "t-sivir", { name: "Sivir Builder" }),
  makeAgent("siv", "t-siv", { name: "Siv" }),
  makeAgent("probe", "t-probe", { name: "Loop2 Probe" }),
];
const LOOP5 = makeThread("loop5", { title: "Reply with exactly LOOP5-THREAD-OK" });

let state: WorkspaceState = createInitialWorkspaceState();
let pending: Array<() => void> = [];
let latest: PaletteState | null = null;
let editor: LexicalEditor = makeEditor();
let originalWorkspace: object;
let client: ClientModule;
let root: Root | null = null;

function makeEditor() {
  return createEditor({
    namespace: "composer-mention-spaces-test",
    nodes: [ComposerEmbedNode],
    onError: (error) => {
      throw error;
    },
  });
}

const listDirectory = (path = "") =>
  new Promise<DirectoryListing>((resolve) => {
    const entries = path === ROOT ? [file("README.md"), file("package.json")] : [];
    pending.push(() => resolve({ path, parentPath: null, entries }));
  });

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({ listDirectory }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  await installPaletteProbe();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  clearFolderListings(listDirectory);
  pending = [];
  latest = null;
  editor = makeEditor();
  document.body.innerHTML = "";
});

afterAll(async () => {
  await removePaletteProbe();
  await mock.module(WORKSPACE, () => originalWorkspace);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const snapshot = () => editor.read($readSnapshot);

function Probe({ caret }: { caret: EditorCaret | null }) {
  const probe = usePaletteProbe({
    caret,
    ops: {
      replaceWithEmbed: (trigger, embed) =>
        editor.update(
          () => $replaceRangeWithEmbed(trigger.nodeKey, trigger.start, trigger.end, embed),
          { discrete: true },
        ),
      replaceWithText: () => undefined,
      insertTrigger: () => undefined,
    },
    filesRoot: ROOT,
    focused: true,
    slash: null,
  });
  latest = probe.state;
  return probe.menu;
}

const render = async () => {
  if (root === null) {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
  }
  const { caret } = snapshot();
  await act(async () => root?.render(<Probe caret={caret} />));
};

const type = async (text: string) => {
  editor.update(() => $setComposerPlainText(text), { discrete: true });
  await render();
};

const typeMore = async (text: string) => {
  editor.update(
    () => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) selection.insertText(text);
    },
    { discrete: true },
  );
  await render();
};

const settle = async () => {
  const batch = pending;
  pending = [];
  await act(async () => {
    for (const resolve of batch) resolve();
  });
};

const press = async (key: string) => {
  let handled = false;
  await act(async () => {
    handled = latest?.handleKeyDown(new KeyboardEvent("keydown", { key })) ?? false;
  });
  await render();
  return handled;
};

const highlighted = () => {
  const shown = shownPalette();
  if (shown === null) throw new Error("Expected an open @ menu");

  return flattenSections(shown.content.sections)[shown.activeIndex]?.label;
};

const useWorkspace = (threads: ReadonlyArray<Thread> = []) => {
  state = { ...createInitialWorkspaceState(), agents: AGENTS, threads: [...threads] };
};

describe("@ mention queries span spaces while they still match", () => {
  test("@Sivir and @Sivir B keep the menu open on Sivir Builder", async () => {
    useWorkspace();

    for (const draft of ["@Sivir ", "@Sivir B", "ask @Sivir Bui"]) {
      await type(draft);
      await settle();
      expect(highlighted()).toBe("Sivir Builder");
    }
  });

  test("Enter on @Sivir B swaps the whole span for the chip and keeps the draft", async () => {
    useWorkspace();
    await type("ask @Sivir B");
    await settle();

    expect(await press("Enter")).toBe(true);

    const { segments, caret } = snapshot();
    expect(segments).toMatchObject([
      { kind: "text", text: "ask " },
      { kind: "embed", embed: { kind: "context", target: "agent", label: "Sivir Builder" } },
      { kind: "text", text: " " },
    ]);
    expect(caret).toMatchObject({ text: " ", offset: 1 });
    expect(shownPalette()).toBeNull();
  });

  test("a multi-word thread title matches as it is typed", async () => {
    useWorkspace([LOOP5]);
    await type("@Reply with");
    await settle();

    expect(highlighted()).toBe("Reply with exactly LOOP5-THREAD-OK");
    expect(await press("Enter")).toBe(true);
    expect(snapshot().segments).toMatchObject([
      { kind: "embed", embed: { target: "thread", label: "Reply with exactly LOOP5-THREAD-OK" } },
      { kind: "text", text: " " },
    ]);
  });

  test("@Loop2 P narrows to the multi-word bot", async () => {
    useWorkspace();
    await type("@Loop2 P");
    await settle();

    expect(highlighted()).toBe("Loop2 Probe");
  });
});

describe("@ mention queries let prose through once nothing matches", () => {
  test("prose after @ closes the menu and leaves Enter to send", async () => {
    useWorkspace([LOOP5]);
    await type("@alice please check this");
    await settle();

    expect(shownPalette()).toBeNull();
    expect(await press("Enter")).toBe(false);
  });

  test("@Siv followed by prose closes once the words stop matching", async () => {
    useWorkspace();
    await type("@Siv");
    await settle();
    expect(highlighted()).toBe("Siv");

    await typeMore(" is great");
    expect(shownPalette()).toBeNull();
    expect(await press("Enter")).toBe(false);
  });

  test("the menu waits on a pending file listing, then closes when it has no match", async () => {
    useWorkspace();
    await type("@alice please");
    expect(shownPalette()?.content?.loading).toBe(true);

    await settle();
    expect(shownPalette()).toBeNull();
    expect(await press("Enter")).toBe(false);
  });

  test("a drilled submenu closes on a multi-word query with no match", async () => {
    useWorkspace();
    await type("");
    await act(async () => latest?.openMentionCategory("agents"));
    await type("@zed");
    expect(shownPalette()?.content?.emptyText).toBe("No matching Scuttleheads");

    await typeMore(" please");
    expect(shownPalette()).toBeNull();
    expect(await press("Enter")).toBe(false);
  });

  test("@ followed by a space and an email address never open the menu", async () => {
    useWorkspace();

    for (const draft of ["@ ", "mail email@example.com"]) {
      await type(draft);
      expect(shownPalette()).toBeNull();
      expect(await press("Enter")).toBe(false);
    }
  });
});

describe("Escape dismisses the @ menu for the rest of the mention", () => {
  test("typing on after Escape keeps the menu closed and Enter free", async () => {
    useWorkspace();
    await type("@Siv");
    await settle();

    expect(await press("Escape")).toBe(true);
    expect(shownPalette()).toBeNull();

    await typeMore("i");
    expect(shownPalette()).toBeNull();

    await typeMore("r B");
    expect(snapshot().caret?.text).toBe("@Sivir B");
    expect(shownPalette()).toBeNull();
    expect(await press("Enter")).toBe(false);
  });

  test("a fresh @ opens the menu again", async () => {
    useWorkspace();
    await type("@Sivir");
    await settle();
    await press("Escape");

    await typeMore(" and ");
    expect(shownPalette()).toBeNull();

    await typeMore("@Sivir B");
    expect(highlighted()).toBe("Sivir Builder");
  });
});
