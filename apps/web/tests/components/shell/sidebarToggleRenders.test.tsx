import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { MotionGlobalConfig, type MotionValue, processFrame } from "motion/react";
import { act, type ComponentProps, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

const resolve = (path: string) => Bun.resolveSync(path, import.meta.dir);
const ROUTER = resolve("@tanstack/react-router");
const SKULLET = resolve("skullet/react");
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  resolve("@base-ui/react/tooltip"),
);
const STUBBED = {
  workspace: resolve("../../../src/lib/workspace.tsx"),
  voice: resolve("../../../src/speech/VoiceContext.tsx"),
  lens: resolve("../../../src/lens/LensProvider.tsx"),
  sidebar: resolve("../../../src/components/shell/Sidebar.tsx"),
  tabBar: resolve("../../../src/components/shell/WorkspaceTabBar.tsx"),
  voiceIndicator: resolve("../../../src/components/speech/GlobalVoiceIndicator.tsx"),
  voiceSetup: resolve("../../../src/components/speech/VoiceQuickSetup.tsx"),
  environmentPrompt: resolve("../../../src/components/shell/WindowsEnvironmentPrompt.tsx"),
  cloudSync: resolve("../../../src/components/settings/useCloudAutoSync.ts"),
  renderMode: resolve("../../../src/lib/renderMode.ts"),
} as const;

const providerRenders = { count: 0 };
const renderer = { software: false };
const originals = new Map<string, object>();
let client: typeof import("react-dom/client");
let shell: typeof import("../../../src/components/shell/AppShell.tsx");
let root: Root | null = null;

const passThrough = ({ children }: { readonly children?: ReactNode }) => children;
const renderNothing = () => null;

function StubSidebar({
  open,
  collapseProgress,
  onCollapse,
}: {
  readonly open: boolean;
  readonly collapseProgress: MotionValue<number>;
  readonly onCollapse: () => void;
}) {
  return (
    <div inert={!open} data-progress={collapseProgress.get()}>
      <button
        type="button"
        aria-label="Collapse sidebar"
        data-sidebar-toggle="collapse"
        onClick={onCollapse}
      />
    </div>
  );
}

const replaceModule = async (path: string, overrides: object) => {
  const original = { ...(await import(path)) };
  originals.set(path, original);
  await mock.module(path, () => ({ ...original, ...overrides }));
};

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  // Bun rewrites a mocked module's live exports, so keep the real provider before mocking it.
  const { SkulletProvider }: typeof import("skullet/react") = await import(SKULLET);
  await replaceModule(SKULLET, {
    SkulletProvider: (props: ComponentProps<typeof SkulletProvider>) => {
      providerRenders.count += 1;
      return <SkulletProvider {...props} />;
    },
  });
  await replaceModule(ISO_LAYOUT_EFFECT, { useIsoLayoutEffect: useLayoutEffect });
  await replaceModule(ROUTER, {
    Link: ({ children }: { readonly children?: ReactNode }) => <a href="/">{children}</a>,
    useNavigate: () => () => Promise.resolve(),
    useRouter: () => ({ history: { push: () => undefined } }),
    useRouterState: <T,>({ select }: { select: (s: object) => T }) =>
      select({ location: { pathname: "/", href: "/" } }),
  });
  await replaceModule(STUBBED.workspace, {
    WorkspaceProvider: passThrough,
    useWorkspaceSelector: <T,>(select: (s: object) => T) => select(createInitialWorkspaceState()),
  });
  await replaceModule(STUBBED.voice, { VoiceProvider: passThrough });
  await replaceModule(STUBBED.lens, { LensProvider: passThrough });
  await replaceModule(STUBBED.sidebar, { Sidebar: StubSidebar });
  await replaceModule(STUBBED.tabBar, { WorkspaceTabBar: renderNothing });
  await replaceModule(STUBBED.voiceIndicator, { GlobalVoiceIndicator: renderNothing });
  await replaceModule(STUBBED.voiceSetup, { VoiceQuickSetup: renderNothing });
  await replaceModule(STUBBED.environmentPrompt, { WindowsEnvironmentPrompt: renderNothing });
  await replaceModule(STUBBED.cloudSync, { useCloudAutoSync: () => undefined });
  await replaceModule(STUBBED.renderMode, { isSoftwareRenderer: () => renderer.software });
  client = await import("react-dom/client");
  shell = await import("../../../src/components/shell/AppShell.tsx");
});

beforeEach(() => {
  MotionGlobalConfig.useManualTiming = true;
  renderer.software = false;
});

afterEach(async () => {
  MotionGlobalConfig.useManualTiming = false;
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  for (const [path, original] of originals) await mock.module(path, () => original);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderShell = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<shell.AppShell>{null}</shell.AppShell>));

  const rail = host.querySelector<HTMLElement>("[data-sidebar-rail]");
  const canvas = host.querySelector<HTMLElement>("[data-workspace-canvas]");
  if (rail === null || canvas === null) throw new Error("The shell drew no rail or canvas.");

  return { rail, canvas };
};

const control = (label: string) => {
  const element = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (element === null) throw new Error(`Nothing labelled "${label}" is on screen.`);

  return element;
};

const GLIDE_FRAMES = 40;

let nowMs = 0;

/** Steps motion through the glide, then waits one real frame for the focus handoff. */
const playGlide = async () => {
  nowMs = Math.max(nowMs, performance.now());
  for (let step = 0; step < GLIDE_FRAMES; step += 1) {
    nowMs += 1000 / 60;
    await act(async () => processFrame(nowMs));
  }
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
};

/** Clicks a toggle and records every inline style the rail and canvas take until the glide lands. */
const toggleAndWatch = async (label: string, rail: HTMLElement, canvas: HTMLElement) => {
  const widths: Array<string> = [];
  const transforms: Array<string> = [];
  const styles = new MutationObserver(() => {
    if (widths.at(-1) !== rail.style.width) widths.push(rail.style.width);
    if (transforms.at(-1) !== canvas.style.transform) transforms.push(canvas.style.transform);
  });
  styles.observe(rail, { attributes: true, attributeFilter: ["style"] });
  styles.observe(canvas, { attributes: true, attributeFilter: ["style"] });

  const button = control(label);
  button.focus();
  await act(async () => button.click());
  await playGlide();
  styles.disconnect();

  return { widths, transforms };
};

describe("Sidebar toggle", () => {
  test("re-renders none of the app's providers when it collapses and expands", async () => {
    const { rail, canvas } = await renderShell();
    const before = providerRenders.count;

    await toggleAndWatch("Collapse sidebar", rail, canvas);
    await toggleAndWatch("Expand sidebar", rail, canvas);

    expect(providerRenders.count).toBe(before);
  });

  test("glides the rail width smoothly while keeping the canvas untransformed", async () => {
    const { rail, canvas } = await renderShell();
    const openWidth = rail.style.width;

    const collapse = await toggleAndWatch("Collapse sidebar", rail, canvas);
    expect(collapse.widths.length).toBeGreaterThan(2);
    expect(collapse.widths.at(-1)).toBe("calc(0px + 0.5rem)");
    expect(collapse.transforms.every((t) => t === "" || t === "none")).toBe(true);
    expect(canvas.style.transform).toBe("");

    const expand = await toggleAndWatch("Expand sidebar", rail, canvas);
    expect(expand.widths.length).toBeGreaterThan(2);
    expect(expand.widths.at(-1)).toBe(openWidth);
    expect(expand.transforms.every((t) => t === "" || t === "none")).toBe(true);
    expect(canvas.style.transform).toBe("");
  });

  test("jumps straight to the collapsed width on a software renderer", async () => {
    renderer.software = true;
    const { rail, canvas } = await renderShell();

    const collapse = await toggleAndWatch("Collapse sidebar", rail, canvas);

    expect(new Set(collapse.widths)).toEqual(new Set(["calc(0px + 0.5rem)"]));
  });

  test("hands keyboard focus across and keeps the hidden toggle inert", async () => {
    const { rail, canvas } = await renderShell();
    const expandSlot = () => control("Expand sidebar").closest("[inert]");

    expect(expandSlot()).not.toBeNull();
    await toggleAndWatch("Collapse sidebar", rail, canvas);
    expect(document.activeElement).toBe(control("Expand sidebar"));
    expect(expandSlot()).toBeNull();
    expect(control("Collapse sidebar").closest("[inert]")).not.toBeNull();

    await toggleAndWatch("Expand sidebar", rail, canvas);
    expect(document.activeElement).toBe(control("Collapse sidebar"));
    expect(control("Collapse sidebar").closest("[inert]")).toBeNull();
    expect(expandSlot()).not.toBeNull();
  });
});
