import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type PcmCaptureOptions, startPcmCapture } from "@/speech/browserPcmCapture.ts";

interface FakeSetup {
  readonly state: AudioContextState;
  readonly resume: (context: FakeAudioContext) => Promise<void>;
  readonly addModule: () => Promise<void>;
  readonly createNode: () => void;
}

const HEALTHY: FakeSetup = {
  state: "running",
  resume: async (context) => context.changeState("running"),
  addModule: async () => undefined,
  createNode: () => undefined,
};

let setup: FakeSetup = HEALTHY;
let contexts: FakeAudioContext[] = [];
let nodes: FakeWorkletNode[] = [];
let stoppedTracks = 0;

class FakeNode {
  readonly gain = { value: 1 };
  connect = () => undefined;
  disconnect = () => undefined;
}

class FakeAudioContext extends EventTarget {
  state: AudioContextState = setup.state;
  closed = false;
  resumes = 0;
  readonly sampleRate = 16_000;
  readonly destination = new FakeNode();
  readonly audioWorklet = { addModule: () => setup.addModule() };
  constructor() {
    super();
    contexts.push(this);
  }
  createMediaStreamSource = () => new FakeNode();
  createGain = () => new FakeNode();
  resume = () => {
    this.resumes += 1;
    return setup.resume(this);
  };
  close = async () => {
    this.closed = true;
  };
  changeState(state: AudioContextState) {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
}

class FakeWorkletNode extends FakeNode {
  readonly port: {
    onmessage: ((event: { readonly data: unknown }) => void) | null;
    postMessage: () => void;
  } = { onmessage: null, postMessage: () => undefined };
  constructor() {
    super();
    setup.createNode();
    nodes.push(this);
  }
}

const REPLACED = ["AudioContext", "AudioWorkletNode", "navigator"] as const;
const originals = new Map(
  REPLACED.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
);

beforeEach(() => {
  setup = HEALTHY;
  contexts = [];
  nodes = [];
  stoppedTracks = 0;
  const track = Object.assign(new EventTarget(), {
    stop: () => {
      stoppedTracks += 1;
    },
  });
  const stream = { active: true, getTracks: () => [track], getAudioTracks: () => [track] };
  const fakes = {
    AudioContext: FakeAudioContext,
    AudioWorkletNode: FakeWorkletNode,
    navigator: { mediaDevices: { getUserMedia: async () => stream } },
  };
  for (const name of REPLACED) {
    Object.defineProperty(globalThis, name, { configurable: true, value: fakes[name] });
  }
});

afterEach(() => {
  for (const [name, descriptor] of originals) {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, descriptor);
  }
});

const capture = (overrides: Partial<PcmCaptureOptions> = {}) =>
  startPcmCapture({ microphoneId: "default", onChunk: () => undefined, ...overrides });

describe("starting the microphone", () => {
  test("wakes an audio context that starts suspended, as it does from the global shortcut", async () => {
    setup = { ...HEALTHY, state: "suspended" };

    await capture();

    expect(contexts[0]?.resumes).toBe(1);
    expect(contexts[0]?.state).toBe("running");
  });

  test("reports a context that never wakes instead of recording silence", async () => {
    setup = { ...HEALTHY, state: "suspended", resume: () => new Promise(() => undefined) };

    await expect(capture({ startTimeoutMs: 1 })).rejects.toMatchObject({
      name: "VoiceCaptureError",
      title: "The microphone could not start",
    });

    expect(contexts[0]?.closed).toBe(true);
    expect(stoppedTracks).toBe(1);
  });

  test.each([
    ["the worklet module fails to load", { addModule: async () => Promise.reject(new Error("x")) }],
    [
      "the worklet node cannot be created",
      {
        createNode: () => {
          throw new Error("x");
        },
      },
    ],
  ])("releases the microphone and the context when %s", async (_, broken) => {
    setup = { ...HEALTHY, ...broken };

    await expect(capture()).rejects.toThrow();

    expect(contexts[0]?.closed).toBe(true);
    expect(stoppedTracks).toBe(1);
  });
});

describe("while recording", () => {
  test("resumes when the system suspends the context, until the capture ends", async () => {
    const recording = await capture();
    contexts[0]?.changeState("suspended");
    expect(contexts[0]?.state).toBe("running");

    recording.cancel();
    contexts[0]?.changeState("suspended");

    expect(contexts[0]?.resumes).toBe(1);
  });

  test("meters speech at a height that shows, more often than it delivers audio", async () => {
    const levels: number[] = [];
    const chunks: number[] = [];
    await capture({
      onLevel: (level) => levels.push(level),
      onChunk: (pcm) => chunks.push(pcm.length),
    });

    nodes[0]?.port.onmessage?.({ data: 0 });
    nodes[0]?.port.onmessage?.({ data: 0.1 });
    nodes[0]?.port.onmessage?.({ data: new Float32Array(2_048) });

    expect(levels).toEqual([0, 0.8]);
    expect(chunks).toEqual([2_048]);
  });
});
