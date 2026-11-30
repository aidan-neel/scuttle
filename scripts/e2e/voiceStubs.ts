import type { Page } from "./cdpDriver.ts";

export interface StubMicrophone {
  readonly deviceId: string;
  readonly label: string;
  readonly groupId?: string;
}

export const YETI: StubMicrophone = { deviceId: "yeti", label: "Yeti Nano", groupId: "g-yeti" };
export const HEADSET: StubMicrophone = {
  deviceId: "headset",
  label: "Jabra Evolve2 65 Headset Microphone (Bluetooth Hands-Free)",
  groupId: "g-headset",
};
export const DEFAULT_YETI: StubMicrophone = {
  deviceId: "default",
  label: "Default - Yeti Nano",
  groupId: "g-yeti",
};

const STATUS = {
  supported: true,
  state: "ready",
  modelId: "stub/model",
  model: "Stub Model",
  size: 1,
  supportsStreaming: false,
  supportsBufferedStreaming: false,
  supportsModelLinking: false,
  supportsTranslation: false,
  languages: ["en"],
  supportsLanguageDetection: false,
  acceleration: "auto",
  benchmarkTier: "cpu",
  modelUnloadTimeout: "min_15",
  gpuDevices: [],
};

/**
 * Replaces microphones and transcription in-page, so no real device opens and no audio leaves it.
 * Tests steer it through `window.__voice`.
 */
export const stubVoice = (page: Page) =>
  page.addInitScript(`(() => {
    const microphonePermission = new EventTarget();
    Object.defineProperty(microphonePermission, "state", { get: () => window.__voice.permission });
    const voice = (window.__voice = {
      devices: ${JSON.stringify([DEFAULT_YETI, YETI, HEADSET])},
      permission: "granted",
      transcript: { text: "Ship the release notes" },
      prompt: null,
      opened: [],
      live: new Set(),
      plug(devices) {
        this.devices = devices;
        navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
        for (const track of [...this.live]) {
          if (devices.some((device) => device.deviceId === track.__device)) continue;
          this.live.delete(track);
          track.stop();
          track.dispatchEvent(new Event("ended"));
        }
      },
      answer(permission) {
        this.permission = permission;
        microphonePermission.dispatchEvent(new Event("change"));
        this.prompt?.();
      },
    });
    const media = navigator.mediaDevices;
    const refuse = (name) => { throw new DOMException("stub " + name, name); };
    media.enumerateDevices = async () => voice.devices.map((device) => ({
      kind: "audioinput",
      groupId: device.groupId ?? "",
      deviceId: voice.permission === "granted" ? device.deviceId : "",
      label: voice.permission === "granted" ? device.label : "",
    }));
    media.getUserMedia = async (constraints) => {
      if (voice.devices.length === 0) refuse("NotFoundError");
      if (voice.permission === "prompt") await new Promise((resolve) => { voice.prompt = resolve; });
      if (voice.permission === "denied") refuse("NotAllowedError");
      const wanted = constraints.audio?.deviceId?.exact ?? "default";
      const device = voice.devices.find((entry) => entry.deviceId === wanted) ??
        (wanted === "default" ? voice.devices[0] : undefined);
      if (device === undefined) refuse("OverconstrainedError");
      voice.opened.push(device.deviceId);
      const context = new AudioContext();
      const tone = context.createOscillator();
      const volume = context.createGain();
      volume.gain.value = 0.2;
      const output = context.createMediaStreamDestination();
      tone.connect(volume).connect(output);
      tone.start();
      const track = output.stream.getAudioTracks()[0];
      Object.defineProperty(track, "label", { value: device.label });
      track.__device = device.deviceId;
      voice.live.add(track);
      const stop = track.stop.bind(track);
      track.stop = () => { voice.live.delete(track); stop(); void context.close().catch(() => undefined); };
      return output.stream;
    };
    const realQuery = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = async (descriptor) =>
      descriptor.name === "microphone" ? microphonePermission : realQuery(descriptor);
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
      if (path === "/api/speech/status") return Response.json(${JSON.stringify(STATUS)});
      if (path === "/api/speech/prepare") return new Response(null, { status: 204 });
      if (path === "/api/speech/transcribe") {
        if (voice.hold) await new Promise((resolve) => { voice.release = resolve; });
        return voice.transcript.error
          ? Response.json({ error: voice.transcript.error }, { status: 500 })
          : Response.json({ durationMs: 1, modelId: "stub/model", ...voice.transcript });
      }
      return real(input, init);
    };
  })()`);
