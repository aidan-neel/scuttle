import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { LEAD_WORK_HOLD_MS } from "../../../src/components/agents/crewRounds.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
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

const HARDWARE_GPU = {
  getExtension: (name: string) =>
    name === "WEBGL_debug_renderer_info"
      ? { UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }
      : { loseContext: () => undefined },
  getParameter: () => "Apple M3",
};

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
  current = false,
  railOpen = false,
  needsYou = new Set<string>(),
}: {
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly current?: boolean;
  readonly railOpen?: boolean;
  readonly needsYou?: ReadonlySet<string>;
}) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(
      <crewRow.CrewRow
        delegations={delegations}
        needsYou={needsYou}
        current={current}
        railOpen={railOpen}
      />,
    );
  });

  return host;
};

const header = (host: HTMLElement) => host.querySelector<HTMLElement>("[data-crew-header]");
const toggle = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>("[data-crew-header] button");

const rerender = (delegations: ReadonlyArray<AgentDelegation>, current: boolean) =>
  act(async () =>
    root?.render(
      <crewRow.CrewRow
        delegations={delegations}
        needsYou={new Set()}
        current={current}
        railOpen={false}
      />,
    ),
  );

describe("CrewRow", () => {
  test("names up to three workers as highlighted blue IDs with no faces", async () => {
    const host = await mount({ delegations: crew(3), current: true });
    const names = [...host.querySelectorAll("[data-crew-name]")];

    expect(names.map((name) => name.textContent)).toEqual(["SCUT-9", "SCUT-10", "SCUT-11"]);
    expect(names.every((name) => name.className.includes("text-input"))).toBe(true);
    expect(host.querySelector("[data-crew-header] .bot-identicon")).toBeNull();
    expect(header(host)?.textContent).toMatch(
      /^Waiting on SCUT-9, SCUT-10 & SCUT-11 for \d+m \d+s$/,
    );
    expect(host.querySelector("[data-face-row]")).toBeNull();
  });

  test("centres its header", async () => {
    const host = await mount({ delegations: crew(2), current: true });

    expect(host.querySelector("[data-crew-row]")?.className).toContain("items-center");
  });

  test("counts four or more workers instead of naming them", async () => {
    const host = await mount({ delegations: crew(4), current: true });

    expect(host.querySelector("[data-crew-name]")).toBeNull();
    expect(header(host)?.textContent).toMatch(/^Waiting on 4 workers for \d+m \d+s$/);
  });

  test("carries the clock only while the Lead waits on the row", async () => {
    const waited = await mount({ delegations: crew(2), current: true });
    expect(waited.querySelector("[data-crew-clock]")).not.toBeNull();
    await act(async () => root?.unmount());

    const plain = await mount({ delegations: crew(2) });
    expect(plain.querySelector("[data-crew-clock]")).toBeNull();
    expect(header(plain)?.textContent).toMatch(/^SCUT-9 & SCUT-10 working/);
  });

  test("keeps its clock through a Lead turn shorter than the hold, so it never blinks", async () => {
    const delegations = crew(2);
    const host = await mount({ delegations, current: true });
    const seen: Array<boolean> = [];
    for (const current of [false, true]) {
      await rerender(delegations, current);
      seen.push(host.querySelector("[data-crew-clock]") !== null);
    }

    expect(seen).toEqual([true, true]);
    expect(header(host)?.textContent).toMatch(/^Waiting on SCUT-9 & SCUT-10 for /);
  });

  test("drops its clock with Waiting on once the Lead's own turn holds the live edge", async () => {
    const delegations = crew(2);
    const host = await mount({ delegations, current: true });
    await rerender(delegations, false);
    await act(async () => Bun.sleep(LEAD_WORK_HOLD_MS + 100));

    expect(host.querySelector("[data-crew-clock]")).toBeNull();
    expect(header(host)?.textContent).toMatch(/^SCUT-9 & SCUT-10 working/);
  });

  test("opens into one row per worker and counts them in the header", async () => {
    const host = await mount({ delegations: crew(3), current: true });
    const button = toggle(host);
    await act(async () => button?.click());

    expect(button?.getAttribute("aria-expanded")).toBe("true");
    expect(header(host)?.textContent).toMatch(/^Waiting on 3 workers for /);
    expect(host.querySelectorAll("[data-crew-worker]").length).toBe(3);
  });

  test("turns the phrase of a worker that needs you blue in the open roster", async () => {
    const workers = crew(2);
    const host = await mount({
      delegations: workers,
      current: true,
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
    const host = await mount({ delegations: crew(3), current: true, railOpen: true });
    await act(async () => header(host)?.click());

    expect(toggle(host)).toBeNull();
    expect(header(host)?.textContent).toMatch(/^Waiting on 3 workers for /);
    expect(host.querySelector("[data-crew-worker]")).toBeNull();
  });

  test("keeps its words and clock while it leaves", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const leaving = { id: "leaving", isPresent: false, register: () => () => undefined };
    await act(async () => {
      root = client.createRoot(host);
      root.render(
        <motion.PresenceContext value={leaving}>
          <crewRow.CrewRow delegations={crew(2)} needsYou={new Set()} current railOpen={false} />
        </motion.PresenceContext>,
      );
    });

    expect(host.querySelector("[data-crew-row]")?.getAttribute("data-crew-row")).toBe("leaving");
    expect(host.querySelector("[data-crew-clock]")).not.toBeNull();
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
    const host = await mount({ delegations: crew(2), current: true });
    const button = toggle(host);
    const chevron = () => button?.querySelector("svg.size-3")?.getAttribute("class");

    expect(chevron()).toContain("rotate-0");

    await act(async () => button?.click());

    expect(chevron()).toContain("rotate-90");
  });

  test("shimmers only while the Lead waits on the row", async () => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    Reflect.set(HTMLCanvasElement.prototype, "getContext", () => HARDWARE_GPU);
    resetRenderModeCache();
    try {
      const waited = await mount({ delegations: crew(2), current: true });
      expect(waited.querySelector("[data-shimmer]")).not.toBeNull();
      await act(async () => root?.unmount());

      const plain = await mount({ delegations: crew(2) });
      expect(plain.querySelector("[data-shimmer]")).toBeNull();
    } finally {
      Reflect.set(HTMLCanvasElement.prototype, "getContext", getContext);
      resetRenderModeCache();
    }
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
