import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { DirectoryEntry, DirectoryListing } from "@scuttle/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { ComposerEmbed } from "../../../src/components/home/composerEmbeds.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";
import {
  installPaletteProbe,
  type PaletteState,
  removePaletteProbe,
  shownPalette,
  usePaletteProbe,
} from "../../support/paletteProbe.tsx";

type ClientModule = typeof import("react-dom/client");
type ListingsModule = typeof import("../../../src/components/home/useFolderListings.ts");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROOT = "/repo";

const dir = (name: string, parent = ROOT): DirectoryEntry => ({
  name,
  path: `${parent}/${name}`,
  isGitRepo: false,
  kind: "directory",
});
const file = (name: string, parent = ROOT): DirectoryEntry => ({
  name,
  path: `${parent}/${name}`,
  isGitRepo: false,
  kind: "file",
});

const TREE: Record<string, ReadonlyArray<DirectoryEntry>> = {
  [ROOT]: [dir("apps"), dir("packages"), file("README.md"), file("package.json")],
  [`${ROOT}/apps`]: [dir("web", `${ROOT}/apps`), file("app.config.ts", `${ROOT}/apps`)],
};

const CURRENT = makeThread("current", { title: "Pack the release" });
const OTHER = makeThread("other", { title: "Pack notes" });

interface PendingList {
  readonly path: string;
  readonly resolve: () => void;
}

let state: WorkspaceState = createInitialWorkspaceState();
let pending: PendingList[] = [];
let requested: string[] = [];
let embeds: ComposerEmbed[] = [];
let latest: PaletteState | null = null;
let originalWorkspace: object;
let client: ClientModule;
let listingsModule: ListingsModule;
let root: Root | null = null;

const listDirectory = (path = "") => {
  requested.push(path);
  return new Promise<DirectoryListing>((resolve, reject) => {
    pending.push({
      path,
      resolve: () => {
        const entries = TREE[path];
        if (entries === undefined) reject(new Error(`Directory not found: ${path}`));
        else resolve({ path, parentPath: null, entries });
      },
    });
  });
};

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
  listingsModule = await import("../../../src/components/home/useFolderListings.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  listingsModule.clearFolderListings(listDirectory);
  pending = [];
  requested = [];
  embeds = [];
  latest = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await removePaletteProbe();
  await mock.module(WORKSPACE, () => originalWorkspace);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const ops = {
  replaceWithEmbed: (_trigger: unknown, embed: ComposerEmbed) => {
    embeds.push(embed);
  },
  replaceWithText: () => undefined,
  insertTrigger: () => undefined,
};

function Probe({ text, filesRoot }: { text: string; filesRoot: string | undefined }) {
  const probe = usePaletteProbe({
    caret: { nodeKey: "n1", text, offset: text.length },
    ops,
    filesRoot,
    focused: true,
    slash: null,
  });
  latest = probe.state;
  return probe.menu;
}

const type = async (
  text: string,
  { filesRoot }: { filesRoot: string | undefined } = { filesRoot: ROOT },
) => {
  if (root === null) {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
  }
  await act(async () => root?.render(<Probe text={text} filesRoot={filesRoot} />));
};

const settle = async () => {
  const batch = pending;
  pending = [];
  await act(async () => {
    for (const entry of batch) entry.resolve();
  });
};

const press = async (key: string) => {
  let handled = false;
  await act(async () => {
    handled = latest?.handleKeyDown(new KeyboardEvent("keydown", { key })) ?? false;
  });
  return handled;
};

const section = (label: string) =>
  shownPalette()
    ?.content?.sections.find((entry) => entry.label === label)
    ?.items.map((item) => item.label);

const useWorkspace = (activeThreadId: string | null = null) => {
  state = {
    ...createInitialWorkspaceState(),
    agents: [makeAgent("sivi", "t-sivi", { name: "Sivi" })],
    threads: [CURRENT, OTHER, makeThread("t-sivi", { title: "Sivi home" })],
    activeThreadId,
  };
};

describe("top-level @ search over project files", () => {
  test("keeps the menu open and swallows Enter while the file listing is in flight", async () => {
    useWorkspace(CURRENT.id);
    await type("@package");

    expect(requested).toEqual([ROOT]);
    expect(shownPalette()?.content?.loading).toBe(true);
    expect(await press("Enter")).toBe(true);
    expect(embeds).toEqual([]);
  });

  test("lists matching files under a Files section, prefix matches first", async () => {
    useWorkspace();
    await type("@a");
    await settle();

    expect(section("Files")).toEqual(["apps/", "packages/", "README.md", "package.json"]);
  });

  test("Enter on a matching file inserts a file chip", async () => {
    useWorkspace(CURRENT.id);
    await type("@package.j");
    await settle();

    expect(section("Files")).toEqual(["package.json"]);
    expect(await press("Enter")).toBe(true);
    expect(embeds).toMatchObject([
      { kind: "context", target: "file", key: `file:${ROOT}/package.json`, path: "package.json" },
    ]);
  });

  test("Enter on a matching folder inserts a folder chip instead of drilling in", async () => {
    useWorkspace(CURRENT.id);
    await type("@packages");
    await settle();

    expect(section("Files")).toEqual(["packages/"]);
    expect(await press("Enter")).toBe(true);
    expect(embeds).toMatchObject([
      { kind: "context", target: "folder", key: `folder:${ROOT}/packages`, label: "packages/" },
    ]);
  });

  test("reuses one listing while the query narrows inside the same folder", async () => {
    useWorkspace();
    await type("@p");
    await type("@pa");
    await settle();
    await type("@pac");
    await type("@pack");

    expect(requested).toEqual([ROOT]);
  });

  test("walks a path query one folder at a time", async () => {
    useWorkspace();
    await type("@apps/app");
    expect(requested).toEqual([ROOT]);

    await settle();
    expect(requested).toEqual([ROOT, `${ROOT}/apps`]);

    await settle();
    expect(section("Files")).toEqual(["apps/app.config.ts"]);
  });

  test("never requests a folder the parent listing does not contain", async () => {
    useWorkspace();
    await type("@nope/x");
    await settle();

    expect(requested).toEqual([ROOT]);
    expect(shownPalette()).toBeNull();
    expect(await press("Enter")).toBe(false);
  });

  test("shows bot matches without waiting on the file listing", async () => {
    useWorkspace();
    await type("@siv");

    expect(shownPalette()?.content?.loading).toBe(false);
    expect(section("Scuttleheads")).toEqual(["Sivi"]);
  });

  test("an empty @ query keeps Recent and categories and lists no files", async () => {
    useWorkspace(CURRENT.id);
    await type("@");

    expect(requested).toEqual([]);
    expect(
      shownPalette()
        ?.content?.sections.at(-1)
        ?.items.map((item) => item.label),
    ).toEqual(["Scuttleheads", "Threads", "Files"]);
  });

  test("without a files root, a file-only query requests nothing and closes", async () => {
    useWorkspace();
    await type("@package.j", { filesRoot: undefined });

    expect(requested).toEqual([]);
    expect(shownPalette()).toBeNull();
    expect(await press("Enter")).toBe(false);
  });

  test("still leaves the current thread out of root search results", async () => {
    useWorkspace(CURRENT.id);
    await type("@pack");
    await settle();

    expect(section("Threads")).toEqual(["Pack notes"]);
    expect(section("Files")).toEqual(["packages/", "package.json"]);
  });
});

describe("@ → Files submenu on the shared listings", () => {
  const openFiles = async () => {
    useWorkspace();
    await type("");
    await act(async () => latest?.openMentionCategory("files"));
    await type("@");
  };

  const labels = () =>
    shownPalette()?.content?.sections.flatMap((entry) => entry.items.map((item) => item.label));

  test("lists the workspace root and drills into a folder with its own request", async () => {
    await openFiles();
    expect(requested).toEqual([ROOT]);
    expect(shownPalette()?.content?.loading).toBe(true);

    await settle();
    expect(labels()).toEqual(["apps", "packages", "README.md", "package.json"]);

    expect(await press("Enter")).toBe(true);
    expect(requested).toEqual([ROOT, `${ROOT}/apps`]);

    await settle();
    expect(shownPalette()?.content?.title).toBe("Files / apps");
    expect(labels()).toEqual(["Use apps/", "web", "app.config.ts"]);
  });

  test("shows the listing error for a folder that cannot be read", async () => {
    await openFiles();
    await settle();
    await press("ArrowDown");
    await press("Enter");
    await settle();

    expect(shownPalette()?.content?.loading).toBe(false);
    expect(shownPalette()?.content?.emptyText).toBe(`Directory not found: ${ROOT}/packages`);
  });
});

describe("resolveFileSearch", () => {
  const loaded = { [ROOT]: { kind: "loaded" as const, entries: TREE[ROOT] ?? [] } };

  test("turns off for an empty query, a missing root, or an unsafe segment", () => {
    const { resolveFileSearch } = listingsModule;

    expect(resolveFileSearch(ROOT, "", loaded)).toEqual({ kind: "off" });
    expect(resolveFileSearch(undefined, "pack", loaded)).toEqual({ kind: "off" });
    expect(resolveFileSearch(ROOT, "../etc", loaded)).toEqual({ kind: "off" });
    expect(resolveFileSearch(ROOT, "/etc", loaded)).toEqual({ kind: "off" });
  });

  test("asks for the next unlisted folder along a path query", () => {
    const { resolveFileSearch } = listingsModule;

    expect(resolveFileSearch(ROOT, "apps/web/x", loaded)).toEqual({
      kind: "pending",
      dir: `${ROOT}/apps`,
    });
  });

  test("settles to no entries when the root listing failed", () => {
    const failed = { [ROOT]: { kind: "failed" as const, message: "nope" } };

    expect(listingsModule.resolveFileSearch(ROOT, "apps/x", failed)).toEqual({
      kind: "ready",
      name: "x",
      entries: [],
    });
  });
});
