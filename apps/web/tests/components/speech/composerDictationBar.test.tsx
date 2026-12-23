import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { composerVoiceFixture } from "../../support/composerVoiceFixture.ts";
import type { ComposerVoice } from "../../../src/speech/useComposerVoice.ts";
import type { ActiveVoicePhase } from "../../../src/speech/voiceModel.ts";

type ClientModule = typeof import("react-dom/client");
type BarModule = typeof import("../../../src/components/speech/ComposerDictationBar.tsx");

let client: ClientModule;
let bar: BarModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  bar = await import("../../../src/components/speech/ComposerDictationBar.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const TARGET = { origin: "inline", targetId: "composer" } as const;
const RECORDING: ActiveVoicePhase = {
  kind: "recording",
  ...TARGET,
  microphone: "Yeti Nano",
  switching: false,
};

const dictating = (phase: ActiveVoicePhase, overrides: Partial<ComposerVoice> = {}) => {
  const idle = composerVoiceFixture();
  if (idle.voice === null) throw new Error("The fixture has no voice");
  const { controller, snapshot } = idle.voice;
  const composerVoice: ComposerVoice = {
    ...idle,
    voice: { controller, snapshot: { ...snapshot, phase } },
    mine: true,
    dictating: true,
    ...overrides,
  };
  return { composerVoice, controller };
};

const render = async (composerVoice: ComposerVoice) => {
  if (root === null) {
    document.body.innerHTML = `<div data-composer><button id="mic" tabindex="0"></button><div data-composer-input tabindex="0"></div><div id="host"></div></div>`;
    const host = document.getElementById("host");
    if (host === null) throw new Error("No host to render into");
    root = client.createRoot(host);
  }
  const next = root;
  await act(async () => next.render(<bar.ComposerDictationBar composerVoice={composerVoice} />));
};

const button = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const text = () => document.querySelector("[data-voice-bar]")?.textContent ?? "";

describe("ComposerDictationBar", () => {
  test("stays away while another composer dictates", async () => {
    await render(dictating(RECORDING, { mine: false }).composerVoice);

    expect(document.querySelector("[data-voice-bar]")).toBeNull();
  });

  test("shows the clock, the waveform, and the words heard so far", async () => {
    const { composerVoice, controller } = dictating(RECORDING);
    await render(composerVoice);
    await act(async () =>
      controller.live.set({
        ...controller.live.get(),
        elapsedMs: 64_000,
        preview: "Ship the release notes",
      }),
    );

    expect(text()).toContain("Listening…");
    expect(text()).toContain("1:04");
    expect(document.querySelector("[data-voice-waveform]")).not.toBeNull();
    expect(document.querySelector("[data-voice-preview]")?.textContent).toBe(
      "Ship the release notes",
    );
  });

  test("offers exactly one way to cancel and one way to finish", async () => {
    const { composerVoice, controller } = dictating(RECORDING);
    const cancel = spyOn(controller, "cancel").mockReturnValue(undefined);
    const stop = spyOn(controller, "stop").mockResolvedValue(undefined);
    await render(composerVoice);

    expect(document.querySelectorAll("[data-voice-bar] button")).toHaveLength(2);
    await act(async () => button("Finish dictation")?.click());
    expect(stop).toHaveBeenCalledTimes(1);
    await act(async () => button("Cancel dictation")?.click());
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  test("holds Done back until the microphone is listening", async () => {
    await render(dictating({ kind: "preparing", ...TARGET }).composerVoice);

    expect(button("Finish dictation")?.getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelector("[data-voice-waveform]")).toBeNull();
  });

  test("leaves only Cancel while it transcribes", async () => {
    await render(dictating({ kind: "transcribing", ...TARGET }).composerVoice);

    expect(text()).toContain("Transcribing…");
    expect(button("Cancel dictation")).not.toBeNull();
    expect(button("Finish dictation")).toBeNull();
  });
});

describe("dictation focus", () => {
  const openFrom = async (selector: string) => {
    await render(dictating(RECORDING, { mine: false }).composerVoice);
    document.querySelector<HTMLElement>(selector)?.focus();
    await render(dictating(RECORDING).composerVoice);
  };

  test("lands on Done when the microphone button started it", async () => {
    await openFrom("#mic");

    expect(document.activeElement).toBe(button("Finish dictation"));
  });

  test("stays in the draft when dictation starts while typing", async () => {
    await openFrom("[data-composer-input]");

    expect(document.activeElement).toBe(document.querySelector("[data-composer-input]"));
  });

  test("returns to the editor when the bar closes with focus inside", async () => {
    await openFrom("#mic");
    let focused = 0;
    const focusEditor = () => {
      focused += 1;
    };
    await render(dictating(RECORDING, { focusEditor }).composerVoice);

    await render(dictating(RECORDING, { mine: false, focusEditor }).composerVoice);

    expect(focused).toBe(1);
  });
});
