import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { DirectoryEntry, DirectoryListing, Thread } from "@scuttle/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { ComposerEmbed } from "../../../src/components/home/composerEmbeds.ts";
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

const entry = (name: string, kind: "directory" | "file", parent = ROOT): DirectoryEntry => ({
  name,
  path: `${parent}/${name}`,
  isGitRepo: false,
  kind,
});

const TREE: Record<string, ReadonlyArray<DirectoryEntry>> = {
  [ROOT]: [
    entry("docs", "directory"),
    entry("thread-dump.log", "file"),
    entry("notes-readme.txt", "file"),
    entry("README.md", "file"),
    entry("readers.ts", "file"),
    entry("package.json", "file"),
  ],
  [`${ROOT}/docs`]: [entry("guide.md", "file", `${ROOT}/docs`)],
};

const LOOP5 = makeThread("loop5", { title: "Reply with exactly LOOP5-THREAD-OK" });

let state: WorkspaceState = createInitialWorkspaceState();
let pending: Array<() => void> = [];
let embeds: ComposerEmbed[] = [];
let latest: PaletteState | null = null;
let originalWorkspace: object;
let client: ClientModule;
let root: Root | null = null;

const listDirectory = (path = "") =>
  new Promise<DirectoryListing>((resolve) => {
    pending.push(() => resolve({ path, parentPath: null, entries: TREE[path] ?? [] }));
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

function Probe({ text }: { text: string }) {
  const probe = usePaletteProbe({
    caret: { nodeKey: "n1", text, offset: text.length },
    ops,
    filesRoot: ROOT,
    focused: true,
    slash: null,
  });
  latest = probe.state;
  return probe.menu;
}

const type = async (text: string) => {
  if (root === null) {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
  }
  await act(async () => root?.render(<Probe text={text} />));
};

const settle = async () => {
  const batch = pending;
  pending = [];
  await act(async () => {
    for (const resolve of batch) resolve();
  });
};

const pressEnter = async () => {
  await act(async () => {
    latest?.handleKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
  });
};

const sectionLabels = () =>
  shownPalette()
    ?.content?.sections.filter((section) => section.items.length > 0)
    .map((section) => section.label);

const section = (label: string) =>
  shownPalette()
    ?.content?.sections.find((entry) => entry.label === label)
    ?.items.map((item) => item.label);

const allLabels = () =>
  shownPalette()?.content?.sections.flatMap((entry) => entry.items.map((item) => item.label));

const useWorkspace = ({
  agents = [],
  threads = [],
  activeThreadId = null,
}: {
  agents?: WorkspaceState["agents"];
  threads?: ReadonlyArray<Thread>;
  activeThreadId?: string | null;
}) => {
  state = { ...createInitialWorkspaceState(), agents, threads: [...threads], activeThreadId };
};

const openCategory = async (category: "agents" | "threads" | "files", query: string) => {
  await type("");
  await act(async () => latest?.openMentionCategory(category));
  await type(`@${query}`);
};

describe("top-level @ search ranks sections by their best match", () => {
  test("@READ puts the prefix-matching README.md above a substring thread match", async () => {
    useWorkspace({ threads: [LOOP5] });
    await type("@READ");
    await settle();

    expect(sectionLabels()).toEqual(["Files", "Threads"]);
    expect(section("Files")?.[0]).toBe("README.md");

    await pressEnter();
    expect(embeds).toMatchObject([
      { kind: "context", target: "file", key: `file:${ROOT}/README.md`, path: "README.md" },
    ]);
  });

  test("Files moves above Threads once the listing arrives", async () => {
    useWorkspace({ threads: [LOOP5] });
    await type("@READ");
    expect(sectionLabels()).toEqual(["Threads"]);

    await settle();
    expect(sectionLabels()).toEqual(["Files", "Threads"]);
  });

  test("a bot keeps the lead when it ties with a thread and a file", async () => {
    useWorkspace({
      agents: [makeAgent("sivir", "t-sivir", { name: "Readme Bot" })],
      threads: [makeThread("t-readme", { title: "Readme rewrite" })],
    });
    await type("@readme");
    await settle();

    expect(sectionLabels()).toEqual(["Scuttleheads", "Threads", "Files"]);
  });

  test("a thread keeps the lead over a file on a tie", async () => {
    useWorkspace({ threads: [makeThread("t-pack", { title: "Package bump" })] });
    await type("@pack");
    await settle();

    expect(sectionLabels()).toEqual(["Threads", "Files"]);
  });

  test("@siv keeps Scuttleheads first when the bot matches better than a thread", async () => {
    useWorkspace({
      agents: [makeAgent("sivir", "t-sivir", { name: "Sivir Builder" })],
      threads: [makeThread("t-other", { title: "Passive checks" })],
    });
    await type("@siv");
    await settle();

    expect(sectionLabels()).toEqual(["Scuttleheads", "Threads"]);
  });

  test("a path query with no leaf name lists the folder under Files", async () => {
    useWorkspace({});
    await type("@docs/");
    await settle();
    await settle();

    expect(section("Files")).toEqual(["docs/guide.md"]);
  });
});

describe("each @ section ranks exact, prefix, word, then substring matches", () => {
  const AGENTS = [
    makeAgent("a1", "t-a1", { name: "Lasivo" }),
    makeAgent("a2", "t-a2", { name: "Team Sivir" }),
    makeAgent("a3", "t-a3", { name: "Sivir Builder" }),
    makeAgent("a4", "t-a4", { name: "Siv" }),
  ];
  const THREADS = [
    LOOP5,
    makeThread("t-reader", { title: "Thread reader" }),
    makeThread("t-read-new", { title: "Read the docs" }),
    makeThread("t-read-old", { title: "Read later" }),
  ];

  test("bots rank in the root search", async () => {
    useWorkspace({ agents: AGENTS });
    await type("@siv");

    expect(section("Scuttleheads")).toEqual(["Siv", "Sivir Builder", "Team Sivir", "Lasivo"]);
  });

  test("threads rank in the root search and keep their order within a tier", async () => {
    useWorkspace({ threads: THREADS });
    await type("@read");

    expect(section("Threads")).toEqual([
      "Read the docs",
      "Read later",
      "Thread reader",
      "Reply with exactly LOOP5-THREAD-OK",
    ]);
  });

  test("the root search ranks before it trims to the result limit", async () => {
    const substringMatches = Array.from({ length: 7 }, (_, index) =>
      makeThread(`t-sub-${index}`, { title: `Thread ${index}` }),
    );
    useWorkspace({ threads: [...substringMatches, makeThread("t-best", { title: "Read me" })] });
    await type("@read");

    expect(section("Threads")).toHaveLength(6);
    expect(section("Threads")?.[0]).toBe("Read me");
  });

  test("files rank in the root search", async () => {
    useWorkspace({});
    await type("@read");
    await settle();

    expect(section("Files")).toEqual([
      "README.md",
      "readers.ts",
      "notes-readme.txt",
      "thread-dump.log",
    ]);
  });

  test("the Scuttleheads submenu ranks its matches", async () => {
    useWorkspace({ agents: AGENTS });
    await openCategory("agents", "siv");

    expect(allLabels()).toEqual(["Siv", "Sivir Builder", "Team Sivir", "Lasivo"]);
  });

  test("the Threads submenu ranks its matches", async () => {
    useWorkspace({ threads: THREADS });
    await openCategory("threads", "read");

    expect(allLabels()).toEqual([
      "Read the docs",
      "Read later",
      "Thread reader",
      "Reply with exactly LOOP5-THREAD-OK",
    ]);
  });

  test("the Files submenu ranks its matches", async () => {
    useWorkspace({});
    await openCategory("files", "read");
    await settle();

    expect(allLabels()).toEqual(["README.md", "readers.ts", "notes-readme.txt", "thread-dump.log"]);
  });
});

describe("@ ranking leaves the existing behavior alone", () => {
  test("an empty query still shows Recent and the categories", async () => {
    useWorkspace({
      agents: [makeAgent("sivir", "t-sivir", { name: "Sivir Builder" })],
      threads: [LOOP5],
    });
    await type("@");

    expect(shownPalette()?.content?.sections.map((entry) => entry.label)).toEqual([
      "Recent",
      undefined,
    ]);
    expect(
      shownPalette()
        ?.content?.sections.at(-1)
        ?.items.map((item) => item.label),
    ).toEqual(["Scuttleheads", "Threads", "Files"]);
  });

  test("the current thread stays out of ranked root and submenu results", async () => {
    const current = makeThread("current", { title: "Read the release notes" });
    useWorkspace({ threads: [current, LOOP5], activeThreadId: current.id });
    await type("@read");

    expect(section("Threads")).toEqual(["Reply with exactly LOOP5-THREAD-OK"]);

    await openCategory("threads", "read");
    expect(allLabels()).toEqual(["Reply with exactly LOOP5-THREAD-OK"]);
  });
});
