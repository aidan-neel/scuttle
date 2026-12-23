import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { DEFAULT_SPEECH_SETTINGS, type SpeechSettings } from "@scuttle/contracts";
import { createVoiceShortcuts } from "@/speech/voiceShortcuts.ts";
import { createTestVoiceController, fakeSpeechApi } from "../support/voiceFixtures.ts";

beforeAll(() => GlobalRegistrator.register());
afterEach(() => {
  document.body.innerHTML = "";
});
afterAll(() => GlobalRegistrator.unregister());

const CHORD = { key: "d", code: "KeyD", ctrlKey: true, shiftKey: true } as const;

function harness(settings: Partial<SpeechSettings> = {}) {
  const microphone = Promise.withResolvers<void>();
  const controller = createTestVoiceController({
    speechApi: async () =>
      fakeSpeechApi({
        getSettings: async () => ({
          ...DEFAULT_SPEECH_SETTINGS,
          shortcutChord: "mod+shift+d",
          ...settings,
        }),
      }),
    startSession: async () => {
      await microphone.promise;
      return {
        finish: async () => "hello",
        cancel: () => undefined,
        switchMicrophone: async () => undefined,
      };
    },
  });
  const shortcuts = createVoiceShortcuts(controller, false);
  const press = (init: KeyboardEventInit = CHORD, target: Element = document.body) => {
    const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
    target.addEventListener("keydown", (dispatched) => {
      if (dispatched instanceof KeyboardEvent) shortcuts.onKeyDown(dispatched);
    });
    target.dispatchEvent(event);
    return event;
  };
  return {
    controller,
    shortcuts,
    press,
    release: () => shortcuts.onKeyUp(new KeyboardEvent("keyup", CHORD)),
    openMicrophone: async () => {
      microphone.resolve();
      await Bun.sleep(5);
    },
    phase: () => controller.getSnapshot().phase.kind,
  };
}

describe("hold to talk", () => {
  test("stops on release even though the settings only loaded while the keys were held", async () => {
    const { controller, press, release, openMicrophone, phase } = harness({ shortcutMode: "hold" });
    press({ key: "d", code: "KeyD", ctrlKey: true, shiftKey: true });
    if (phase() === "idle") void controller.start("inline");
    await openMicrophone();
    expect(controller.getSnapshot().settings.shortcutMode).toBe("hold");

    release();
    await Bun.sleep(0);

    expect(phase()).not.toBe("recording");
  });

  test("stops when the window loses focus, because the release will not be seen", async () => {
    const { controller, press, shortcuts, openMicrophone, phase } = harness({
      shortcutMode: "hold",
    });
    await controller.refresh();
    press();
    await openMicrophone();
    expect(phase()).toBe("recording");

    shortcuts.onBlur();

    expect(phase()).toBe("transcribing");
  });

  test("keeps going when a permission prompt takes focus while the microphone opens", async () => {
    const { controller, press, shortcuts, openMicrophone, phase } = harness({
      shortcutMode: "hold",
    });
    await controller.refresh();
    press();
    shortcuts.onBlur();

    await openMicrophone();

    expect(phase()).toBe("recording");
  });
});

describe("Escape while dictating", () => {
  const recording = async () => {
    const result = harness();
    void result.controller.start("inline");
    await result.openMicrophone();
    return result;
  };
  const mount = (html: string): Element => {
    document.body.innerHTML = html;
    const target = document.querySelector("[data-target]");
    if (target === null) throw new Error("The markup has no target");
    return target;
  };

  test("cancels dictation", async () => {
    const { press, phase } = await recording();

    const event = press({ key: "Escape" }, mount("<p data-target></p>"));

    expect(phase()).toBe("idle");
    expect(event.defaultPrevented).toBe(true);
  });

  test.each([
    ["an open menu", '<div role="menu"><i data-target></i></div>'],
    ["another dialog", '<div role="dialog"><i data-target></i></div>'],
    [
      "the composer's own palette",
      '<div data-composer-input aria-expanded="true"><i data-target></i></div>',
    ],
  ])("is left to %s", async (_, html) => {
    const { press, phase } = await recording();

    const event = press({ key: "Escape" }, mount(html));

    expect(phase()).toBe("recording");
    expect(event.defaultPrevented).toBe(false);
  });

  test("cancels dictation inside a dialog that holds the dictating composer", async () => {
    const { press, phase } = await recording();

    press(
      { key: "Escape" },
      mount('<div role="dialog"><i data-target></i><div data-voice-bar></div></div>'),
    );

    expect(phase()).toBe("idle");
  });

  test("is left to an input method that is composing text", async () => {
    const { press, phase } = await recording();

    press({ key: "Escape", isComposing: true });

    expect(phase()).toBe("recording");
  });
});
