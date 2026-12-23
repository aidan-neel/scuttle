import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act, StrictMode } from "react";
import type { Root } from "react-dom/client";
import { composerVoiceFixture } from "../../support/composerVoiceFixture.ts";
import type { ComposerVoice } from "../../../src/speech/useComposerVoice.ts";
import type { ActiveVoicePhase } from "../../../src/speech/voiceModel.ts";

type ClientModule = typeof import("react-dom/client");
type BarModule = typeof import("../../../src/components/speech/ComposerDictationBar.tsx");
type DraftModule = typeof import("../../../src/components/speech/ComposerDictationDraft.tsx");

let client: ClientModule;
let bar: BarModule;
let draft: DraftModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  bar = await import("../../../src/components/speech/ComposerDictationBar.tsx");
  draft = await import("../../../src/components/speech/ComposerDictationDraft.tsx");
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

const render = async (composerVoice: ComposerVoice, hasDraft = false) => {
  if (root === null) {
    document.body.innerHTML = `<div data-composer><button id="mic" tabindex="0"></button><div data-composer-input tabindex="0"></div><div id="host"></div></div>`;
    const host = document.getElementById("host");
    if (host === null) throw new Error("No host to render into");
    root = client.createRoot(host);
  }
  const next = root;
  await act(async () =>
    next.render(
      <>
        <draft.ComposerDictationDraft
          composerVoice={composerVoice}
          room="inline"
          hasDraft={hasDraft}
        >
          <p id="draft">Typed first</p>
        </draft.ComposerDictationDraft>
        <bar.ComposerDictationBar composerVoice={composerVoice} hasDraft={hasDraft} />
      </>,
    ),
  );
};

const button = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const barText = () => document.querySelector("[data-voice-bar]")?.textContent ?? "";
const hostText = () => document.getElementById("host")?.textContent ?? "";
const draftHidden = () => document.getElementById("draft")?.closest(".opacity-0") !== null;
const hear = (controller: ReturnType<typeof dictating>["controller"], preview: string) =>
  act(async () => controller.live.set({ ...controller.live.get(), elapsedMs: 64_000, preview }));

describe("ComposerDictationBar", () => {
  test("stays away while another composer dictates", async () => {
    await render(dictating(RECORDING, { mine: false }).composerVoice);

    expect(document.querySelector("[data-voice-bar]")).toBeNull();
  });

  test("says it is listening where the draft goes, until words take that place", async () => {
    const { composerVoice, controller } = dictating(RECORDING);
    await render(composerVoice);
    expect(hostText()).toContain("Listening…");
    expect(draftHidden()).toBe(true);

    await hear(controller, "Ship the release notes");

    expect(document.querySelector("[data-voice-preview]")?.textContent).toBe(
      "Ship the release notes",
    );
    expect(hostText()).not.toContain("Listening…");
    expect(barText()).toBe("1:04");
    expect(document.querySelector("[data-voice-waveform]")).not.toBeNull();
  });

  test("keeps a typed draft in view above the words it hears", async () => {
    const { composerVoice, controller } = dictating(RECORDING);
    await render(composerVoice, true);
    expect(hostText()).not.toContain("Listening…");

    await hear(controller, "and tag it");

    expect(draftHidden()).toBe(false);
    expect(hostText()).toContain("Typed firstand tag it");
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

  test("holds Finish back until the microphone is listening", async () => {
    await render(dictating({ kind: "preparing", ...TARGET }).composerVoice);

    expect(button("Finish dictation")?.getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelector("[data-voice-waveform]")).toBeNull();
    expect(hostText()).toContain("Starting microphone…");
  });

  test("says once that it is transcribing, beside the words when there are any", async () => {
    const { composerVoice, controller } = dictating({ kind: "transcribing", ...TARGET });
    await render(composerVoice);
    expect(hostText().match(/Transcribing…/g)).toHaveLength(1);
    expect(barText()).toBe("");

    await hear(controller, "Ship it");

    expect(hostText().match(/Transcribing…/g)).toHaveLength(1);
    expect(barText()).toBe("Transcribing…");
  });

  test("keeps Cancel live and Finish in place while it transcribes", async () => {
    await render(dictating(RECORDING).composerVoice);
    const finish = button("Finish dictation");

    await render(dictating({ kind: "transcribing", ...TARGET }).composerVoice);

    expect(button("Cancel dictation")?.getAttribute("aria-disabled")).not.toBe("true");
    expect(button("Finish dictation")).toBe(finish);
    expect(finish?.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(finish);
  });
});

describe("dictation focus", () => {
  const openFrom = async (selector: string) => {
    await render(dictating(RECORDING, { mine: false }).composerVoice);
    document.querySelector<HTMLElement>(selector)?.focus();
    await render(dictating(RECORDING).composerVoice);
  };

  test("lands on Finish when the microphone button started it", async () => {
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

  test.each([
    ["the listening text", ".text-fg-muted"],
    ["the live words", "[data-voice-preview]"],
    ["the meter", "[data-voice-waveform]"],
  ])("goes to the editor when %s is pressed", async (_, selector) => {
    let focused = 0;
    const { composerVoice, controller } = dictating(RECORDING, {
      focusEditor: () => {
        focused += 1;
      },
    });
    await render(composerVoice);
    if (selector === "[data-voice-preview]") await hear(controller, "Ship it");
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });

    await act(async () => document.querySelector(selector)?.dispatchEvent(press));

    expect(focused).toBe(1);
    expect(press.defaultPrevented).toBe(true);
  });

  test("keeps focus on Finish when Strict Mode replays effects", async () => {
    await openFrom("#mic");
    await act(async () => root?.render(null));
    document.getElementById("mic")?.focus();
    let returned = 0;
    const { composerVoice } = dictating(RECORDING, {
      focusEditor: () => {
        returned += 1;
      },
    });

    await act(async () =>
      root?.render(
        <StrictMode>
          <bar.ComposerDictationBar composerVoice={composerVoice} hasDraft={false} />
        </StrictMode>,
      ),
    );

    expect(document.activeElement).toBe(button("Finish dictation"));
    expect(returned).toBe(0);
  });
});
