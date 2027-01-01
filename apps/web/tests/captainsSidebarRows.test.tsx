import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { EnvironmentId } from "@scuttle/contracts";
import { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import { act } from "react";
import type { UnifiedAgentRow, UnifiedThreadRow } from "../src/lib/useFleetThreads.ts";
import { createWorkspaceController } from "../src/lib/workspaceController.ts";
import { cloudAgent, cloudThread } from "./support/cloudFleetFixtures.ts";
import {
  actionTarget,
  all,
  click,
  installCaptainsIntegration,
  nameOf,
  named,
  PLAIN,
  settle,
  showSidebar,
  text,
  world,
} from "./support/captainsIntegrationHarness.tsx";
import { makeAgent, makeThread, TEST_TIME } from "./support/workspaceFixtures.ts";

const FLEET = Bun.resolveSync("../src/lib/fleet.tsx", import.meta.dir);
const FLEET_THREADS = Bun.resolveSync("../src/lib/useFleetThreads.ts", import.meta.dir);
const LATER = "2026-12-17T00:00:00.000Z";

const base = createWorkspaceController({ kind: "local" });
const remoteSettles: unknown[][] = [];
const controller = {
  ...base,
  actions: {
    ...base.actions,
    settleThread: (id: string, settled: boolean) => {
      remoteSettles.push([id, settled]);
      return Promise.resolve(PLAIN);
    },
  },
};
const host = (id: string, name: string) => ({
  environment: { id: EnvironmentId.make(id), name },
  hostName: name,
});
const REMOTE: UnifiedThreadRow = {
  kind: "live",
  location: "remote",
  thread: makeThread("remote-1", {
    title: "Train the ranker",
    updatedAt: LATER,
    status: { kind: "running", startedAt: LATER, phase: "working" },
  }),
  controller,
  ...host("env_build", "Build Box"),
  online: true,
};
const CLOUD: UnifiedThreadRow = {
  kind: "cloud",
  thread: { ...cloudThread, id: "cloud-1", title: "Draft the post", updatedAt: LATER },
  ...host("env_studio", "Studio Mac"),
  hostState: "offline",
  online: false,
};
const local = (agent: ReturnType<typeof makeAgent>): UnifiedAgentRow => ({
  kind: "live",
  location: "local",
  agent,
  controller: null,
  environment: null,
  hostName: null,
  online: true,
});

let threadRows: ReadonlyArray<UnifiedThreadRow> = [];
let agentRows: ReadonlyArray<UnifiedAgentRow> = [];
const cloudPatches: unknown[][] = [];
const fleet = {
  cloud: {
    cloudAgents: [],
    cloudThreads: [],
    updateCloudThread: (...args: ReadonlyArray<unknown>) => {
      cloudPatches.push([...args]);
      return Promise.resolve();
    },
  },
  hasMultipleEnvironments: true,
  local: null,
  remotes: new Map(),
  machines: [],
};
let originals: ReadonlyArray<readonly [string, object]> = [];

beforeAll(async () => {
  const fleetModule = { ...(await import(FLEET)) };
  const rowsModule = { ...(await import(FLEET_THREADS)) };
  originals = [
    [FLEET, fleetModule],
    [FLEET_THREADS, rowsModule],
  ];
  await mock.module(FLEET, () => ({ ...fleetModule, useFleet: () => fleet }));
  await mock.module(FLEET_THREADS, () => ({
    ...rowsModule,
    useUnifiedThreads: () => ({ rows: threadRows, loading: false, failed: false }),
    useUnifiedAgents: () => ({ rows: agentRows, loading: false }),
  }));
});

installCaptainsIntegration();

const localSettles: unknown[][] = [];
beforeEach(() => {
  threadRows = [];
  agentRows = [];
  for (const calls of [cloudPatches, remoteSettles, localSettles]) calls.length = 0;
  Reflect.set(actionTarget, "settleThread", (...args: ReadonlyArray<unknown>) => {
    localSettles.push([...args]);
    return Promise.resolve();
  });
});

afterAll(async () => {
  Reflect.deleteProperty(actionTarget, "settleThread");
  for (const [path, original] of originals) await mock.module(path, () => original);
});

const section = (name: string) => named("section[aria-label]", name);
const rowsIn = (name: string) =>
  [...section(name).querySelectorAll<HTMLAnchorElement>("a")].map((row) => row.textContent ?? "");
const agentRow = (id: string) => named(`[data-agent-row="${id}"]`, "");
const openMenu = async (row: HTMLElement) => {
  await act(async () =>
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
  );
  await settle();
  return all('[role="menuitem"]').map(nameOf);
};

describe("agents among the Captains", () => {
  test("lists an agent once, with its mark and its page", async () => {
    const scout = makeAgent("scout", "scout-home", { name: "Scout" });
    const waiting = makeAgent("waiting", "waiting-home", { name: "Mender" });
    agentRows = [
      local(scout),
      local(waiting),
      local(makeAgent("rook-agent", "rook", { name: "Old Rook" })),
      { ...CLOUD, agent: { ...cloudAgent, id: "cloud-bot", name: "Drifter" } },
    ];
    world.state = {
      ...world.state,
      agents: [scout, waiting],
      threads: [
        ...world.state.threads,
        makeThread("scout-home", {
          status: { kind: "running", startedAt: TEST_TIME, phase: "working" },
        }),
        makeThread("waiting-home", {
          status: { kind: "needs-input", approvalId: ApprovalId.make("approval-1") },
        }),
      ],
      agentThreadIds: new Set([ThreadId.make("scout-home"), ThreadId.make("waiting-home")]),
    };
    await showSidebar();

    const names = rowsIn("Captains").join("|");
    for (const name of ["Rook", "Scout", "Mender", "Drifter"]) expect(names).toContain(name);
    expect(names).not.toContain("Old Rook");
    expect(agentRow("scout").getAttribute("href")).toBe("/bots/scout");
    expect(agentRow("scout").querySelector('[aria-label="Working"]')).not.toBeNull();
    expect(agentRow("waiting").textContent).toContain("need you");
    expect(agentRow("cloud-bot").textContent).toContain("Studio Mac");
    expect(rowsIn("Threads").join("|")).not.toContain("home");

    await click(agentRow("scout"));
    expect(world.pathname()).toBe("/bots/scout");
  });

  test("keeps the agent's own menu", async () => {
    agentRows = [local(makeAgent("scout", "scout-home", { name: "Scout" }))];
    await showSidebar();
    const items = await openMenu(agentRow("scout"));
    expect(items.some((item) => item.includes("Hide from sidebar"))).toBe(true);
    expect(items.some((item) => item.includes("Settle"))).toBe(false);
  });

  test("adds a Captain from the header", async () => {
    const create = mock(() => undefined);
    await showSidebar(create);
    await click(named("button", "New Captain"));
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("thread rows", () => {
  test("leaves side chats and subagents to the right pane", async () => {
    world.state = {
      ...world.state,
      threads: [
        PLAIN,
        makeThread("side", { title: "Quick question", splitKind: "side_chat" }),
        makeThread("sub", { title: "Read the docs", splitKind: "subagent" }),
        makeThread("fork", { title: "Other approach", splitKind: "fork" }),
      ],
    };
    await showSidebar();
    expect(rowsIn("Threads").map((row) => row.trim())).toEqual(["Fix login", "Other approach"]);
  });

  test("settles from the row, moves focus on and undoes", async () => {
    await showSidebar();
    const button = named("button", "Settle Fix login");
    expect(button.tabIndex).toBe(0);
    button.focus();
    await click(button);

    expect(localSettles).toEqual([["plain", true]]);
    expect(document.activeElement?.getAttribute("data-thread-row")).toBe("chat-1");
    expect(named('[role="status"]', "Settled Fix login")).toBeDefined();

    await click(named("button", "Undo"));
    expect(localSettles.at(-1)).toEqual(["plain", false]);
  });

  test("drops Undo and reports it when settling fails", async () => {
    Reflect.set(actionTarget, "settleThread", () => Promise.reject(new Error("offline")));
    await showSidebar();
    await click(named("button", "Settle Fix login"));
    expect(all("button").some((item) => nameOf(item) === "Undo")).toBe(false);
    expect(text()).toContain("Couldn't save. Try again.");
  });

  test("offers no Settle on a settled thread", async () => {
    world.state = {
      ...world.state,
      threads: [PLAIN, makeThread("done", { title: "Shipped", settledAt: TEST_TIME })],
    };
    await showSidebar();
    await click(named('section[aria-label="Settled"] button', "Settled"));
    expect(text()).toContain("Shipped");
    expect(all('button[aria-label^="Settle "]').map(nameOf)).toEqual(["Settle Fix login"]);
  });
});

describe("threads on other machines", () => {
  test("lists them by last change, with their machine", async () => {
    threadRows = [REMOTE, CLOUD];
    world.state = {
      ...world.state,
      threads: [
        makeThread("newest", { title: "Newest", updatedAt: "2026-12-18T00:00:00.000Z" }),
        makeThread("pointer", { title: "Pointer", remoteThreadId: ThreadId.make("remote-1") }),
        PLAIN,
      ],
    };
    await showSidebar();
    const rows = [...section("Threads").querySelectorAll<HTMLElement>("[data-thread-row]")];
    const titles = ["Newest", "Train the ranker", "Draft the post", "Fix login"];
    expect(rows).toHaveLength(titles.length);
    for (const [index, title] of titles.entries())
      expect(rows[index]?.textContent).toContain(title);
    expect(rows[1]?.textContent).toContain("Build Box");
    expect(rows[1]?.querySelector('[aria-label="Working"]')).not.toBeNull();
    expect(rows[2]?.getAttribute("href")).toBe("/threads/cloud-1");
  });

  test("settles each where it lives", async () => {
    threadRows = [REMOTE, CLOUD];
    await showSidebar();
    await click(named("button", "Settle Train the ranker"));
    expect(remoteSettles).toEqual([["remote-1", true]]);

    await click(named("button", "Settle Draft the post"));
    await click(named("button", "Undo"));
    expect(cloudPatches).toEqual([
      ["cloud-1", { settledAt: expect.any(String) }],
      ["cloud-1", { settledAt: null }],
    ]);
  });

  test("pins one from its menu", async () => {
    threadRows = [CLOUD];
    await showSidebar();
    const items = await openMenu(named("[data-thread-row]", "Draft the post"));
    expect(items).toEqual(["Pin", "Settle", "Archive"]);
    await click(named('[role="menuitem"]', "Pin"));
    expect(cloudPatches).toEqual([["cloud-1", { pinnedAt: expect.any(String) }]]);
  });
});
