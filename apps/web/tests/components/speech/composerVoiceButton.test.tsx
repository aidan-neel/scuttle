import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { composerVoiceFixture } from "../../support/composerVoiceFixture.ts";
import type { VoicePhase } from "../../../src/speech/voiceModel.ts";

type ClientModule = typeof import("react-dom/client");
type ButtonModule = typeof import("../../../src/components/speech/ComposerVoiceButton.tsx");

let client: ClientModule;
let button: ButtonModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  button = await import("../../../src/components/speech/ComposerVoiceButton.tsx");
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

const renderMic = async (phase: VoicePhase) => {
  const composerVoice = composerVoiceFixture();
  if (composerVoice.voice === null) throw new Error("The fixture has no voice");
  const { controller, snapshot } = composerVoice.voice;
  const start = spyOn(controller, "start").mockResolvedValue(undefined);

  const host = document.body.appendChild(document.createElement("div"));
  root = client.createRoot(host);
  const voice = { controller, snapshot: { ...snapshot, phase } };
  await act(async () =>
    root?.render(<button.ComposerVoiceButton composerVoice={{ ...composerVoice, voice }} />),
  );

  const mic = document.querySelector<HTMLButtonElement>('[aria-label="Dictate"]');
  if (mic === null) throw new Error("No microphone button");
  return { mic, start };
};

describe("ComposerVoiceButton", () => {
  test("starts dictating into its own draft", async () => {
    const { mic, start } = await renderMic({ kind: "idle" });

    await act(async () => mic.click());

    expect(start).toHaveBeenCalledWith("inline", "composer");
  });

  test("is unavailable but still reachable while another draft is dictating", async () => {
    const { mic, start } = await renderMic({
      kind: "recording",
      origin: "inline",
      targetId: "another-draft",
      microphone: "Yeti Nano",
      switching: false,
    });

    await act(async () => mic.click());

    expect(start).not.toHaveBeenCalled();
    expect(mic.getAttribute("aria-disabled")).toBe("true");
    expect(mic.tabIndex).toBe(0);
  });
});
