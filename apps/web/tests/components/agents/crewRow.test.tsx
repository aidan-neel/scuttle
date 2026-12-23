import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { AgentDelegation, CrewApproval, RespondApprovalInput } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { CrewAsks } from "../../../src/components/agents/CrewRowWorkers.tsx";
import {
  type LeadIdentity,
  LeadIdentityContext,
} from "../../../src/components/agents/leadIdentity.ts";
import { type CrewMember, toCrewMember } from "../../../src/components/thread/crew/useCrew.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeDelegation, makeThread } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type CrewRowModule = typeof import("../../../src/components/agents/CrewRow.tsx");
type InlineLinkModule = typeof import("../../../src/components/thread/SubagentInlineLink.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

let state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: ClientModule;
let motion: typeof import("motion/react");
let crewRow: CrewRowModule;
let inlineLink: InlineLinkModule;
let root: Root | null = null;
const cancelThreadDelegation = mock(async () => null);
const navigations: Array<unknown> = [];

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceActions: () => ({ cancelThreadDelegation }),
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    useNavigate: () => (options: unknown) => {
      navigations.push(options);
      return Promise.resolve();
    },
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  crewRow = await import("../../../src/components/agents/CrewRow.tsx");
  inlineLink = await import("../../../src/components/thread/SubagentInlineLink.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  state = { ...state, threads: [] };
  navigations.length = 0;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const worker = (key: string, overrides: Partial<AgentDelegation> = {}) =>
  makeDelegation(`d-${key}`, {
    key,
    childThreadId: ThreadId.make(`child-${key}`),
    createdAt: ago(75_000),
    ...overrides,
  });

const crew = (count: number) => Array.from({ length: count }, (_, i) => worker(`SCUT-${9 + i}`));

const NO_ASKS: CrewAsks = { members: [], respond: async () => undefined };

const BOT: LeadIdentity = { name: "Scout", avatar: deriveBotAvatar("scout"), face: null };

const syncThreads = (delegations: ReadonlyArray<AgentDelegation>) => {
  state = {
    ...state,
    threads: delegations.map((delegation) =>
      makeThread(delegation.childThreadId, {
        status:
          delegation.status === "running"
            ? { kind: "running", startedAt: delegation.createdAt, phase: "working" }
            : { kind: "idle" },
      }),
    ),
  };
};

const mount = async (
  delegations: ReadonlyArray<AgentDelegation>,
  { asks = NO_ASKS, leadWorking = false }: { asks?: CrewAsks; leadWorking?: boolean } = {},
) => {
  syncThreads(delegations);
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(
      <LeadIdentityContext value={BOT}>
        <crewRow.CrewRow delegations={delegations} crew={asks} leadWorking={leadWorking} />
      </LeadIdentityContext>,
    );
  });

  return host;
};

const header = (host: HTMLElement) => host.querySelector<HTMLElement>("[data-crew-header]");
const toggle = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>("[data-crew-header] button");
const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[data-crew-worker]")];

const asking = (delegation: AgentDelegation): CrewMember => {
  const approval: CrewApproval = {
    approval: {
      id: ApprovalId.make("ask-1"),
      threadId: delegation.childThreadId,
      turnId: TurnId.make("turn-1"),
      kind: "permission",
      title: "Run bun test",
      options: [
        { id: "allow", label: "Allow" },
        { id: "decline", label: "Deny" },
      ],
      status: "pending",
      createdAt: delegation.createdAt,
    },
    delegationId: delegation.id,
    childThreadId: delegation.childThreadId,
    title: delegation.title,
  };

  return toCrewMember(
    delegation,
    { bot: undefined, lead: undefined, model: "Claude Opus 5.5" },
    undefined,
    approval,
  );
};

describe("CrewRow", () => {
  test("says how many workers are on it and for how long, in one line", async () => {
    const host = await mount(crew(2));

    expect(header(host)?.textContent).toBe("2 workers on it for 1m 15s");
    expect(host.querySelector("[data-crew-row]")?.className).toContain("items-center");
    expect(host.querySelector("[data-crew-header] .bot-identicon")).toBeNull();
  });

  test("leaves the clock to the lead's work row while the lead works", async () => {
    const host = await mount(crew(2), { leadWorking: true });

    expect(header(host)?.textContent).toBe("2 workers on it");
    expect(host.querySelector("[data-crew-clock]")).toBeNull();
  });

  test("offers cancellation for queued workers in the open roster", async () => {
    const host = await mount([
      worker("SCUT-9"),
      worker("SCUT-10", { status: "queued", queue: { reason: "cpu", position: 1 } }),
    ]);
    await act(async () => toggle(host)?.click());
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('button[aria-label="Cancel queued worker SCUT-10"]')
        ?.click(),
    );
    expect(cancelThreadDelegation).toHaveBeenCalledWith("d-SCUT-10");
  });

  test("opens into one row per worker with its task and status", async () => {
    const host = await mount(crew(3));
    const button = toggle(host);
    await act(async () => button?.click());

    expect(button?.getAttribute("aria-expanded")).toBe("true");
    expect(button?.tabIndex).toBe(0);
    expect(rows(host)).toHaveLength(3);
    expect(rows(host)[0]?.textContent).toContain("Working");
  });

  test("opens a worker's thread from its row", async () => {
    const host = await mount(crew(2));
    await act(async () => toggle(host)?.click());
    const links = rows(host).map((row) => row.querySelector("a"));

    expect(links.map((link) => link?.getAttribute("href"))).toEqual([
      "/threads/child-SCUT-9",
      "/threads/child-SCUT-10",
    ]);
    expect(links.every((link) => link?.tabIndex === 0)).toBe(true);

    await act(async () => links[1]?.click());

    expect(navigations).toEqual([
      { to: "/threads/$threadId", params: { threadId: "child-SCUT-10" } },
    ]);
  });

  test("answers a worker's permission from its row", async () => {
    const answers: Array<RespondApprovalInput> = [];
    const workers = crew(2);
    const host = await mount(workers, {
      asks: {
        members: workers.slice(1).map(asking),
        respond: async (_, __, input) => {
          answers.push(input);
        },
      },
    });
    await act(async () => toggle(host)?.click());
    const allow = rows(host)[1]?.querySelector<HTMLButtonElement>('[aria-label^="Allow"]');
    const skip = rows(host)[1]?.querySelector<HTMLButtonElement>('[aria-label^="Skip"]');

    expect(rows(host)[0]?.querySelector("button")).toBeNull();
    expect(skip?.textContent).toBe("Skip");
    expect([allow?.tabIndex, skip?.tabIndex]).toEqual([0, 0]);

    await act(async () => allow?.click());

    expect(answers).toEqual([{ optionId: "allow" }]);
  });

  test("does not count a worker waiting on approval as working", async () => {
    const waiting = worker("SCUT-9");
    const host = await mount([waiting], {
      asks: {
        members: [asking(waiting)],
        respond: async () => undefined,
      },
    });

    expect(host.querySelector("[data-crew-row]")?.getAttribute("data-crew-row")).toBe("done");
    expect(host.querySelector("[data-crew-receipt]")?.textContent).toBe("1 worker needs you");
  });

  test("keeps its words while it leaves", async () => {
    const workers = crew(2);
    syncThreads(workers);
    const host = document.createElement("div");
    document.body.append(host);
    const leaving = { id: "leaving", isPresent: false, register: () => () => undefined };
    await act(async () => {
      root = client.createRoot(host);
      root.render(
        <motion.PresenceContext value={leaving}>
          <crewRow.CrewRow delegations={workers} crew={NO_ASKS} leadWorking={false} />
        </motion.PresenceContext>,
      );
    });

    expect(host.querySelector("[data-crew-row]")?.getAttribute("data-crew-row")).toBe("leaving");
    expect(header(host)?.textContent).toBe("2 workers on it for 1m 15s");
  });

  test("freezes into a receipt once every worker settles", async () => {
    const done = (key: string) =>
      worker(key, { status: "completed", createdAt: ago(300_000), completedAt: ago(48_000) });
    const host = await mount([done("SCUT-9"), done("SCUT-10")]);

    expect(host.querySelector("[data-crew-row]")?.getAttribute("data-crew-row")).toBe("done");
    expect(host.querySelector("[data-crew-receipt]")?.textContent).toBe(
      "2 workers finished in 4m 12s",
    );
    expect(host.querySelector("[data-crew-clock]")).toBeNull();
  });

  test("points its chevron right while closed and down once opened", async () => {
    const host = await mount(crew(2));
    const button = toggle(host);
    const chevron = () => button?.querySelector("svg")?.getAttribute("class");

    expect(chevron()).toContain("rotate-0");

    await act(async () => button?.click());

    expect(chevron()).toContain("rotate-90");
  });
});

describe("SubagentInlineLink", () => {
  test("reads as a plain link in prose with no face before the key", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    await act(async () => {
      root = client.createRoot(host);
      root.render(
        <p>
          Asked <inlineLink.SubagentInlineLink threadId="child-SCUT-9" label="SCUT-9" />
        </p>,
      );
    });
    const link = host.querySelector("a");

    expect(link?.textContent).toBe("SCUT-9");
    expect(link?.querySelector(".bot-identicon, svg")).toBeNull();
  });
});
