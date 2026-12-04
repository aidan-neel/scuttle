import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { SkillSettings, UpdateSkillSettingsInput } from "@scuttle/contracts";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { applySkillSettingsInput, shouldShowSkillsOptIn } from "@/lib/skillSettings.ts";
type ClientModule = typeof import("react-dom/client");
type ToastModule = typeof import("../../../src/components/shell/SkillsOptInToast.tsx");
type SectionModule = typeof import("../../../src/components/settings/SkillsSection.tsx");

let client: ClientModule;
let toast: ToastModule;
let section: SectionModule;
let motion: typeof import("motion/react");
let root: Root | null = null;

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/switch", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  toast = await import("../../../src/components/shell/SkillsOptInToast.tsx");
  section = await import("../../../src/components/settings/SkillsSection.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

/** Stands in for the server: settings outlive every mount, like the scuttle_meta rows. */
const makeServer = () => {
  let saved: SkillSettings = { enabled: false, optInPromptResolved: false };
  return {
    read: () => saved,
    update: (input: UpdateSkillSettingsInput) => {
      saved = applySkillSettingsInput(saved, input);
      return saved;
    },
  };
};

const mount = async (server: ReturnType<typeof makeServer>) => {
  const { SkillsOptInToast } = toast;
  const { SkillsToggleGroup } = section;
  function App() {
    const [settings, setSettings] = useState(server.read);
    const update = (input: UpdateSkillSettingsInput) => setSettings(server.update(input));
    return (
      <>
        <SkillsToggleGroup
          settings={settings}
          error={null}
          onEnabledChange={(enabled) => update({ enabled })}
        />
        <SkillsOptInToast
          visible={shouldShowSkillsOptIn(settings)}
          onEnable={() => update({ enabled: true, optInPromptResolved: true })}
          onDismiss={() => update({ optInPromptResolved: true })}
        />
      </>
    );
  }
  if (root !== null) await act(async () => root?.unmount());
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<App />));
};

const skillsSwitch = () => document.querySelector<HTMLElement>('[role="switch"]');
const toastShown = () => document.querySelector('section[aria-label="Skills"]') !== null;

const click = async (label: string) => {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === label);
  if (button === undefined) throw new Error(`No "${label}" button is on screen.`);
  await act(async () => button.click());
};

describe("skills opt-in", () => {
  test("the Settings toggle starts off and toggles skills on and off", async () => {
    const server = makeServer();
    await mount(server);
    expect(skillsSwitch()?.getAttribute("aria-checked")).toBe("false");

    await act(async () => skillsSwitch()?.click());
    expect(skillsSwitch()?.getAttribute("aria-checked")).toBe("true");
    expect(server.read().enabled).toBe(true);

    await act(async () => skillsSwitch()?.click());
    expect(skillsSwitch()?.getAttribute("aria-checked")).toBe("false");
    expect(server.read().enabled).toBe(false);
  });

  test("Enable turns skills on and the toast never returns, even after skills go off", async () => {
    const server = makeServer();
    await mount(server);
    expect(toastShown()).toBe(true);
    expect(document.body.textContent).toContain("Enable Scuttle skills?");
    expect(document.body.textContent).toContain(
      "Turn on built-in workflows like /scuttle:go. Change anytime in Settings.",
    );

    await click("Enable");
    expect(toastShown()).toBe(false);
    expect(skillsSwitch()?.getAttribute("aria-checked")).toBe("true");

    await act(async () => skillsSwitch()?.click());
    await mount(server);
    expect(server.read()).toEqual({ enabled: false, optInPromptResolved: true });
    expect(toastShown()).toBe(false);
  });

  test("the toast anchors bottom-right with an equal inset on both edges", async () => {
    await mount(makeServer());
    const classes = document.querySelector('section[aria-label="Skills"]')?.classList;
    expect(classes?.contains("right-5")).toBe(true);
    expect(classes?.contains("bottom-5")).toBe(true);
    expect([...(classes ?? [])].some((name) => name.includes("top-"))).toBe(false);
  });

  test("Not now keeps skills off and the toast stays gone after a reload", async () => {
    const server = makeServer();
    await mount(server);
    await click("Not now");
    expect(toastShown()).toBe(false);
    expect(skillsSwitch()?.getAttribute("aria-checked")).toBe("false");

    await mount(server);
    expect(server.read()).toEqual({ enabled: false, optInPromptResolved: true });
    expect(toastShown()).toBe(false);
  });
});
