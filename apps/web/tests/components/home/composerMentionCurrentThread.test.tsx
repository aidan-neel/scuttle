import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { MentionView } from "../../../src/components/home/ComposerMentionMenu.tsx";
import type { PaletteContent } from "../../../src/components/home/ComposerPalette.tsx";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type MentionModule = typeof import("../../../src/components/home/ComposerMentionMenu.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);

const at = (minute: number) => `2026-12-04T00:${String(minute).padStart(2, "0")}:00.000Z`;
const CURRENT = makeThread("current", { title: "Fix the sidebar", updatedAt: at(50) });
const OTHERS = [
  makeThread("older-1", { title: "Fix the router", updatedAt: at(40) }),
  makeThread("older-2", { title: "Fix the tests", updatedAt: at(30) }),
  makeThread("older-3", { title: "Fix the docs", updatedAt: at(20) }),
];
const BOT = makeAgent("sivi", "t-sivi", { name: "Sivi", updatedAt: at(45) });
const BOT_THREAD = makeThread("t-sivi", { title: "Sivi home", updatedAt: at(55) });

let state: WorkspaceState = createInitialWorkspaceState();
let originalWorkspace: object;
let client: ClientModule;
let mentions: MentionModule;
let root: Root | null = null;

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({ listDirectory: () => Promise.resolve({ entries: [] }) }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  mentions = await import("../../../src/components/home/ComposerMentionMenu.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originalWorkspace);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const noop = () => undefined;

const mentionLabels = async (
  activeThreadId: string | null,
  view: MentionView,
  query = "",
): Promise<ReadonlyArray<ReadonlyArray<string>>> => {
  state = {
    ...createInitialWorkspaceState(),
    agents: [BOT],
    threads: [CURRENT, ...OTHERS, BOT_THREAD],
    activeThreadId,
  };
  const renders: PaletteContent[] = [];
  const Probe = () => {
    const content = mentions.useMentionContent({
      view,
      query,
      filesRoot: undefined,
      enabled: true,
      drill: noop,
      embed: noop,
    });
    renders.push(content);
    return null;
  };
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Probe />));
  const content = renders.at(-1);
  if (content === undefined) throw new Error("Expected mention content");

  return content.sections.map((section) => section.items.map((item) => item.label));
};

describe("@-mention menu inside a thread", () => {
  test("leaves the current thread out of Recent and fills the slot with the next item", async () => {
    const [recent] = await mentionLabels(CURRENT.id, { kind: "root" });

    expect(recent).toEqual(["Sivi", "Fix the router", "Fix the tests"]);
  });

  test("leaves the current thread out of root search results but keeps matching bots", async () => {
    const [bots, threads] = await mentionLabels(CURRENT.id, { kind: "root" }, "i");

    expect(bots).toEqual(["Sivi"]);
    expect(threads).toEqual(["Fix the router", "Fix the tests", "Fix the docs"]);
  });

  test("leaves the current thread out of the Threads view", async () => {
    const [threads] = await mentionLabels(CURRENT.id, { kind: "threads" });

    expect(threads).toEqual(["Fix the router", "Fix the tests", "Fix the docs"]);
  });

  test("lists every plain thread when no thread is open", async () => {
    const [recent] = await mentionLabels(null, { kind: "root" });

    expect(recent).toEqual(["Fix the sidebar", "Sivi", "Fix the router"]);
  });
});
