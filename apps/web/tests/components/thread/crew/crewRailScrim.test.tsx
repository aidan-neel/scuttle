import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import type { Thread } from "@scuttle/contracts";
import * as motion from "motion/react";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type LayoutModule = typeof import("../../../../src/components/thread/crew/CrewRailLayout.tsx");
type StoreModule = typeof import("../../../../src/lib/crewRail.ts");

const CREW_RAIL = Bun.resolveSync(
  "../../../../src/components/thread/crew/CrewRail.tsx",
  import.meta.dir,
);
const HEADER = Bun.resolveSync(
  "../../../../src/components/shell/WorkspaceHeaderContext.tsx",
  import.meta.dir,
);
// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const SCRIM = "[data-crew-rail-scrim]";
const TOGGLE = 'button[aria-label="Show live crew rail"]';
const NARROW_PANELS = 520;
const WIDE_PANELS = 1150;

let originals: ReadonlyArray<readonly [string, Record<string, unknown>]> = [];
let client: ClientModule;
let layout: LayoutModule;
let store: StoreModule;
let root: Root | null = null;
let panelsWidth = 0;
let widthDescriptor: PropertyDescriptor | undefined;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  originals = await Promise.all(
    [ISO_LAYOUT_EFFECT, CREW_RAIL, HEADER].map(
      async (path) => [path, { ...(await import(path)) }] as const,
    ),
  );
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(CREW_RAIL, () => ({
    CrewRail: ({ className }: { readonly className?: string }) => (
      <aside data-crew-rail="" className={className}>
        <button type="button">Filter</button>
      </aside>
    ),
  }));
  await mock.module(HEADER, () => ({
    WorkspaceHeaderActions: ({ children }: { readonly children: ReactNode }) => <>{children}</>,
  }));
  GlobalRegistrator.register({ settings: { device: { prefersReducedMotion: "reduce" } } });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  widthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get: () => panelsWidth,
  });
  client = await import("react-dom/client");
  layout = await import("../../../../src/components/thread/crew/CrewRailLayout.tsx");
  store = await import("../../../../src/lib/crewRail.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  store.setCrewRailOpen(false);
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  for (const [path, original] of originals) await mock.module(path, () => original);
  if (widthDescriptor !== undefined) {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", widthDescriptor);
  }
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const thread = { id: "thread-lead" } as unknown as Thread;

/** Mounts the layout with the rail open; `floats` stands in for the container query under 81.25rem. */
const mount = async (panels: number, floats: boolean) => {
  panelsWidth = panels;
  const style = document.createElement("style");
  const slot = floats ? "[data-crew-rail-slot] { position: absolute; }" : "";
  style.textContent = `div { --container-composer: 48rem; } ${slot}`;
  document.head.append(style);
  store.setCrewRailOpen(true);
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => {
    root?.render(
      <layout.CrewRailLayout thread={thread} headerMenu={null}>
        <p>Transcript</p>
      </layout.CrewRailLayout>,
    );
  });
};

const switchThread = async () => {
  await act(async () => {
    root?.render(
      <layout.CrewRailLayout thread={{ ...thread, id: ThreadId.make("second") }} headerMenu={null}>
        <p>Second transcript</p>
      </layout.CrewRailLayout>,
    );
  });
};

const railOpen = () => document.querySelector("[data-crew-rail]") !== null;

describe("crew rail scrim", () => {
  test("dims the transcript only while the open rail floats over it", async () => {
    await mount(NARROW_PANELS, true);

    expect(document.querySelectorAll(SCRIM)).toHaveLength(1);
  });

  test("stays away when the floating rail fits beside the reading column", async () => {
    await mount(WIDE_PANELS, true);

    expect(document.querySelector(SCRIM)).toBeNull();
  });

  test("stays away when the rail docks", async () => {
    await mount(NARROW_PANELS, false);

    expect(document.querySelector(SCRIM)).toBeNull();
  });

  test("a rail over the conversation stays behind when switching threads", async () => {
    await mount(NARROW_PANELS, true);
    expect(localStorage.getItem("scuttle.crewRail.open")).not.toBe("1");

    await switchThread();

    expect(railOpen()).toBe(false);
  });

  test("a rail beside the conversation survives a change of thread", async () => {
    await mount(WIDE_PANELS, true);
    expect(localStorage.getItem("scuttle.crewRail.open")).toBe("1");

    await switchThread();

    expect(railOpen()).toBe(true);
  });

  test("a click on the scrim closes the rail and hands focus to its toggle", async () => {
    await mount(NARROW_PANELS, true);

    await act(async () => {
      document.querySelector<HTMLElement>(SCRIM)?.click();
    });

    expect(railOpen()).toBe(false);
    expect(document.activeElement).toBe(document.querySelector(TOGGLE));
  });

  test("Escape closes the floating rail and its scrim", async () => {
    await mount(NARROW_PANELS, true);
    document.querySelector<HTMLElement>("[data-crew-rail] button")?.focus();

    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });

    expect(railOpen()).toBe(false);
    expect(document.querySelector(SCRIM)).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(TOGGLE));
  });
});
