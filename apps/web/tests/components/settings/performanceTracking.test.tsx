import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ModelPerformanceSummary, ModelPerfRun } from "@scuttle/contracts";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import "../../support/happyDomAnimationCancel.ts";

type ClientModule = typeof import("react-dom/client");
type SectionModule = typeof import("../../../src/components/settings/PerformanceSection.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/switch", import.meta.dir),
);
const DEPENDENT_TEXT = ["Measured runs", "Leaderboard", "Recent runs", "Copy summary"];

const RUN: ModelPerfRun = {
  id: "run_1",
  providerId: "claude",
  model: "claude-opus-5-5",
  durationMs: 12_000,
  inputTokens: 900,
  outputTokens: 600,
  cacheReadTokens: 0,
  tokensPerSecond: 50,
  costUsd: 0.1,
  createdAt: "2026-12-01T00:00:00.000Z",
};

let originals: { workspace: object; isoLayoutEffect: object };
let client: ClientModule;
let section: SectionModule;
let sample: ModelPerformanceSummary;
let motion: typeof import("motion/react");
let root: Root | null = null;
let trackingEnabled = true;
let saveFails = false;
let loadStalls = false;

const actions = {
  getPerformanceSummary: () =>
    loadStalls
      ? new Promise<ModelPerformanceSummary>(() => undefined)
      : Promise.resolve({ ...sample, trackingEnabled }),
  updatePerformanceSettings: async (input: { readonly trackingEnabled: boolean }) => {
    if (saveFails) throw new Error("offline");
    trackingEnabled = input.trackingEnabled;

    return { trackingEnabled };
  },
};

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceActions: () => actions,
    useWorkspaceSelector: () => 0,
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  section = await import("../../../src/components/settings/PerformanceSection.tsx");
  const { SAMPLE_PERFORMANCE_SUMMARY } =
    await import("../../../src/components/settings/SettingsSkeletons.tsx");
  sample = { ...SAMPLE_PERFORMANCE_SUMMARY, recentRuns: [RUN], summaryLines: ["claude 9.2/10"] };
});

beforeEach(() => {
  trackingEnabled = true;
  saveFails = false;
  loadStalls = false;
});

const unmount = async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
};

afterEach(unmount);

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const render = async () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<section.PerformanceSection />));
  await settle();

  return container;
};

const trackingSwitch = (container: HTMLElement) => {
  const found = container.querySelector<HTMLElement>(
    '[role="switch"][aria-label="Track model performance"]',
  );
  if (found === null) throw new Error("The tracking switch is missing");

  return found;
};

const flip = async (container: HTMLElement) => {
  const control = trackingSwitch(container);
  control.focus();
  await act(async () => control.click());
  await settle();
};

const expectDetails = (container: HTMLElement, shown: boolean) => {
  for (const text of DEPENDENT_TEXT) expect(container.textContent?.includes(text)).toBe(shown);

  const timeframe = container.querySelector('[role="group"][aria-label="Timeframe"]');
  const refresh = container.querySelector('button[aria-label="Refresh performance"]');
  expect(timeframe !== null).toBe(shown);
  expect(refresh !== null).toBe(shown);
};

describe("PerformanceSection tracking toggle", () => {
  test("renders only the toggle when tracking is off", async () => {
    trackingEnabled = false;
    const container = await render();

    expect(trackingSwitch(container).getAttribute("aria-checked")).toBe("false");
    expectDetails(container, false);
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  test("renders the dependent sections when tracking is on", async () => {
    const container = await render();

    expect(trackingSwitch(container).getAttribute("aria-checked")).toBe("true");
    expectDetails(container, true);
  });

  test("hides and reveals the sections while focus stays on the toggle", async () => {
    const container = await render();

    await flip(container);
    expectDetails(container, false);
    expect(document.activeElement).toBe(trackingSwitch(container));

    await flip(container);
    expectDetails(container, true);
    expect(document.activeElement).toBe(trackingSwitch(container));
  });

  test("keeps the sections and shows the error when saving fails", async () => {
    const container = await render();
    saveFails = true;
    await flip(container);

    expect(trackingSwitch(container).getAttribute("aria-checked")).toBe("true");
    expect(container.textContent).toContain("offline");
    expectDetails(container, true);
  });

  test("stays hidden when reopened before the summary reloads", async () => {
    await flip(await render());
    await unmount();
    loadStalls = true;

    expectDetails(await render(), false);
  });
});
