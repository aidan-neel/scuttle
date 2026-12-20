import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { LeadIdentityContext } from "../../../src/components/agents/leadIdentity.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeDelegation } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type CrewRowModule = typeof import("../../../src/components/agents/CrewRow.tsx");
type InlineLinkModule = typeof import("../../../src/components/thread/SubagentInlineLink.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const state: WorkspaceState = createInitialWorkspaceState();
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

const mount = async ({
  delegations,
  working = new Set(delegations.filter((d) => d.status === "running").map((d) => d.id)),
  railOpen = false,
  needsYou = new Set<string>(),
}: {
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly working?: ReadonlySet<string>;
  readonly railOpen?: boolean;
  readonly needsYou?: ReadonlySet<string>;
}) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(
      <LeadIdentityContext
        value={{ name: "Pip", avatar: { shape: "orb", color: "pink" }, face: null }}
      >
        <crewRow.CrewRow
          delegations={delegations}
          working={working}
          needsYou={needsYou}
          railOpen={railOpen}
        />
      </LeadIdentityContext>,
    );
  });

  return host;
};

const header = (host: HTMLElement) => host.querySelector<HTMLElement>("[data-crew-header]");
const toggle = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>("[data-crew-header] button");

describe("CrewRow", () => {
  test("names up to three workers as highlighted blue IDs with no faces", async () => {
    const host = await mount({ delegations: crew(3) });
    const names = [...host.querySelectorAll("[data-crew-name]")];

    expect(names.map((name) => name.textContent)).toEqual(["SCUT-9", "SCUT-10", "SCUT-11"]);
    expect(names.every((name) => name.className.includes("text-input"))).toBe(true);
    expect(host.querySelector("[data-crew-header] .bot-identicon")).toBeNull();
    expect(header(host)?.textContent).toBe("SCUT-9, SCUT-10 & SCUT-11 working");
    expect(host.querySelector("[data-face-row]")).toBeNull();
  });

  test("never says Waiting on or runs a clock while its workers run", async () => {
    const host = await mount({ delegations: crew(2) });

    expect(host.textContent).not.toContain("Waiting on");
    expect(host.querySelector("[data-crew-clock]")).toBeNull();
    expect(host.querySelector("[data-shimmer]")).toBeNull();
  });

  test("counts only live workers and switches to the receipt when the last run stops", async () => {
    const delegations = crew(7);
    const host = await mount({ delegations, working: new Set(["d-SCUT-9"]), railOpen: true });
    expect(header(host)?.textContent).toBe("1 worker working");
    await act(async () =>
      root?.render(
        <LeadIdentityContext
          value={{ name: "Pip", avatar: { shape: "orb", color: "pink" }, face: null }}
        >
          <crewRow.CrewRow
            delegations={delegations}
            working={new Set()}
            needsYou={new Set()}
            railOpen
          />
        </LeadIdentityContext>,
      ),
    );
    expect(header(host)?.textContent).toBe("7 workers finished");
  });

  test("centres its header", async () => {
    const host = await mount({ delegations: crew(2) });

    expect(host.querySelector("[data-crew-row]")?.className).toContain("items-center");
  });

  test("counts four or more workers instead of naming them", async () => {
    const host = await mount({ delegations: crew(4) });

    expect(host.querySelector("[data-crew-name]")).toBeNull();
    expect(header(host)?.textContent).toBe("4 workers working");
  });

  test("shows only the queue count until a worker starts", async () => {
    const host = await mount({
      delegations: [worker("SCUT-9", { status: "queued", queue: { reason: "cap", position: 2 } })],
    });
    expect(header(host)?.textContent).toBe("1 queued");
    await act(async () => toggle(host)?.click());
    expect(host.textContent).toContain("Queued #2");
  });

  test("offers cancellation for queued workers without counting them as working", async () => {
    const host = await mount({
      delegations: [
        worker("SCUT-9"),
        worker("SCUT-10", { status: "queued", queue: { reason: "cpu", position: 1 } }),
      ],
    });
    await act(async () => toggle(host)?.click());
    expect(header(host)?.textContent).toBe("1 worker working, 1 queued");
    expect(host.textContent).toContain("Queued #1");
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('button[aria-label="Cancel queued worker SCUT-10"]')
        ?.click(),
    );
    expect(cancelThreadDelegation).toHaveBeenCalledWith("d-SCUT-10");
  });
  test("opens into one row per worker and counts them in the header", async () => {
    const host = await mount({ delegations: crew(3) });
    const button = toggle(host);
    await act(async () => button?.click());

    expect(button?.getAttribute("aria-expanded")).toBe("true");
    expect(header(host)?.textContent).toBe("3 workers working");
    expect(host.querySelectorAll("[data-crew-worker]").length).toBe(3);
    expect(host.querySelectorAll("[data-crew-worker] .bot-identicon")).toHaveLength(3);
  });

  test("turns the phrase of a worker that needs you blue in the open roster", async () => {
    const workers = crew(2);
    const host = await mount({
      delegations: workers,
      needsYou: new Set(["d-SCUT-10"]),
    });
    await act(async () => toggle(host)?.click());
    const phrases = [...host.querySelectorAll("[data-worker-phrase]")];

    expect(phrases.map((phrase) => phrase.getAttribute("data-worker-phrase"))).toEqual([
      "faint",
      "input",
    ]);
    expect(phrases[1]?.querySelector(".text-attention")?.textContent).toBe("Needs your OK");
  });

  test("opens a worker's thread from its key without toggling the row", async () => {
    const host = await mount({ delegations: crew(3) });
    const keys = [...host.querySelectorAll<HTMLAnchorElement>("[data-crew-name] a")];

    expect(keys.map((key) => key.getAttribute("href"))).toEqual([
      "/threads/child-SCUT-9",
      "/threads/child-SCUT-10",
      "/threads/child-SCUT-11",
    ]);
    expect(keys.every((key) => key.tabIndex === 0)).toBe(true);

    await act(async () => keys[1]?.click());

    expect(navigations).toEqual([
      { to: "/threads/$threadId", params: { threadId: "child-SCUT-10" } },
    ]);
    expect(toggle(host)?.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector("[data-crew-worker]")).toBeNull();
  });

  test("toggles from the words outside the keys and from a focusable chevron", async () => {
    const host = await mount({ delegations: crew(2) });
    const words = host.querySelector<HTMLElement>("[data-crew-header] > span");
    const button = toggle(host);

    expect(button?.tabIndex).toBe(0);
    expect(button?.getAttribute("aria-label")).toBe("Show workers");

    await act(async () => words?.click());

    expect(button?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelectorAll("[data-crew-worker]").length).toBe(2);

    await act(async () => button?.click());

    expect(button?.getAttribute("aria-expanded")).toBe("false");
  });

  test("only counts and never opens while the Crew Rail owns the roster", async () => {
    const host = await mount({ delegations: crew(3), railOpen: true });
    await act(async () => header(host)?.click());

    expect(toggle(host)).toBeNull();
    expect(header(host)?.textContent).toBe("3 workers working");
    expect(host.querySelector("[data-crew-worker]")).toBeNull();
  });

  test("keeps its words while it leaves", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const leaving = { id: "leaving", isPresent: false, register: () => () => undefined };
    await act(async () => {
      root = client.createRoot(host);
      root.render(
        <motion.PresenceContext value={leaving}>
          <crewRow.CrewRow
            delegations={crew(2)}
            working={new Set(crew(2).map((d) => d.id))}
            needsYou={new Set()}
            railOpen={false}
          />
        </motion.PresenceContext>,
      );
    });

    expect(host.querySelector("[data-crew-row]")?.getAttribute("data-crew-row")).toBe("leaving");
    expect(header(host)?.textContent).toBe("SCUT-9 & SCUT-10 working");
  });

  test("freezes into one faint receipt line with no faces", async () => {
    const done = (key: string) =>
      worker(key, { status: "completed", createdAt: ago(300_000), completedAt: ago(48_000) });
    const host = await mount({ delegations: [done("SCUT-9"), done("SCUT-10"), done("SCUT-11")] });

    expect(host.querySelector("[data-crew-row]")?.getAttribute("data-crew-row")).toBe("done");
    expect(host.querySelector(".bot-identicon")).toBeNull();
    expect(host.querySelector("[data-crew-receipt]")?.textContent).toBe(
      "SCUT-9, SCUT-10 & SCUT-11 finished, worked for 4m 12s",
    );
    expect(header(host)?.querySelector("svg.text-danger")).toBeNull();
    expect(header(host)?.className).toContain("text-fg-faint");
  });

  test("ends a receipt with a red glyph when a worker failed", async () => {
    const host = await mount({
      delegations: [
        worker("SCUT-9", { status: "completed", completedAt: ago(10_000) }),
        worker("SCUT-10", { status: "failed", completedAt: ago(10_000) }),
      ],
    });

    expect(host.querySelector("[data-crew-receipt]")?.textContent).toBe(
      "SCUT-9 & SCUT-10 finished, worked for 1m 05s, 1 failed",
    );
    expect(header(host)?.querySelector("svg.text-danger")).not.toBeNull();
  });

  test("points its chevron right while closed and down once opened", async () => {
    const host = await mount({ delegations: crew(2) });
    const button = toggle(host);
    const chevron = () => button?.querySelector("svg.size-3")?.getAttribute("class");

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
