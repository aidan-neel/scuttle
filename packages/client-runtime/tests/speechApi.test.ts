import { afterEach, describe, expect, it } from "bun:test";
import {
  DEFAULT_SPEECH_SETTINGS,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  SPEECH_STREAM_MAX_CHUNK_BYTES,
} from "@scuttle/contracts";
import { decodeSpeechPcmRequest } from "@scuttle/shared/speech";
import { createScuttleSpeechApi } from "../src/speechApi.ts";
import {
  openSpeechStream,
  resolveSpeechStreamUrl,
  type SpeechSocket,
} from "../src/speechStream.ts";

const originalFetch = globalThis.fetch;

const MODEL = {
  id: "parakeet",
  name: "Parakeet",
  description: "Fast English",
  size: 600_000_000,
  languages: ["en"],
  recommended: true,
  supportsStreaming: true,
  supportsLanguageDetection: false,
  supportsTranslation: false,
  active: true,
  state: "installed" as const,
};

interface Captured {
  readonly url: string;
  readonly method: string;
  readonly contentType: string | null;
  readonly body: unknown;
}

const stubFetch = (respond: (url: string) => { status?: number; body?: unknown }) => {
  const calls: Captured[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      contentType: new Headers(init?.headers).get("Content-Type"),
      body: init?.body,
    });
    const { status = 200, body = null } = respond(url);
    return status === 204
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return calls;
};

describe("createScuttleSpeechApi", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("hits each speech endpoint with the right method and decodes responses", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/prepare")) return { status: 204 };
      if (url.includes("/settings")) return { body: DEFAULT_SPEECH_SETTINGS };
      if (url.includes("/dictionary")) return { body: { projectId: "p 1", words: [] } };
      if (url.endsWith("/download")) return { body: { models: [MODEL], cancelled: false } };
      if (url.includes("/models")) return { body: { models: [MODEL] } };
      return { body: { supported: false, reason: "No CPU support" } };
    });
    const api = createScuttleSpeechApi("http://host:1/");

    expect(await api.getStatus()).toEqual({ supported: false, reason: "No CPU support" });
    expect((await api.listModels({ benchmarks: true })).models[0]?.id).toBe("parakeet");
    expect((await api.downloadModel("parakeet")).cancelled).toBe(false);
    await api.cancelDownload("parakeet");
    await api.selectModel("parakeet");
    await api.removeModel("parakeet");
    await api.linkModel("/models/x.gguf");
    await api.prepare();
    expect((await api.getSettings()).shortcutChord).toBe("mod+shift+d");
    await api.updateSettings({ backgroundAutoSend: true });
    await api.getProjectDictionary("p 1");
    await api.updateProjectDictionary("p 1", [{ term: "T3 Code", aliases: ["TJ Joat"] }]);

    expect(calls.map((c) => `${c.method} ${c.url.replace("http://host:1", "")}`)).toEqual([
      "GET /api/speech/status",
      "GET /api/speech/models?benchmarks=1",
      "POST /api/speech/models/download",
      "POST /api/speech/models/cancel",
      "POST /api/speech/models/select",
      "POST /api/speech/models/remove",
      "POST /api/speech/models/link",
      "POST /api/speech/prepare",
      "GET /api/speech/settings",
      "PUT /api/speech/settings",
      "GET /api/speech/projects/p%201/dictionary",
      "PUT /api/speech/projects/p%201/dictionary",
    ]);
    expect(calls[3]?.body).toBe(JSON.stringify({ modelId: "parakeet" }));
    expect(calls[6]?.body).toBe(JSON.stringify({ path: "/models/x.gguf" }));
    expect(calls[11]?.body).toBe(
      JSON.stringify({ words: [{ term: "T3 Code", aliases: ["TJ Joat"] }] }),
    );
  });

  it("sends transcription audio as framed octet-stream Float32 PCM", async () => {
    const calls = stubFetch(() => ({ body: { text: "hello" } }));
    const pcm = new Float32Array([0.25, -0.5, 1]);
    const result = await createScuttleSpeechApi().transcribe(
      pcm,
      DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
    );

    expect(result).toEqual({ text: "hello" });
    expect(calls[0]?.contentType).toBe("application/octet-stream");
    const decoded = decodeSpeechPcmRequest(calls[0]?.body as Uint8Array);
    expect(decoded.rawOptions).toEqual(DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
    expect(Array.from(new Float32Array(decoded.pcm.slice().buffer))).toEqual([0.25, -0.5, 1]);
  });

  it("surfaces the server error message when a request fails", async () => {
    stubFetch(() => ({ status: 409, body: { error: "Model is still downloading." } }));
    const error = await createScuttleSpeechApi()
      .selectModel("parakeet")
      .catch((cause: unknown) => cause);
    expect(String((error as { cause?: unknown }).cause)).toContain("Model is still downloading.");
  });
});

class FakeSocket implements SpeechSocket {
  binaryType: BinaryType = "blob";
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  readonly sent: Array<string | ArrayBufferView<ArrayBuffer>> = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: string | ArrayBufferView<ArrayBuffer>) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.(new Event("open"));
  }
  emit(payload: unknown) {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(payload) }));
  }
  get json() {
    return this.sent.filter((d): d is string => typeof d === "string").map((d) => JSON.parse(d));
  }
  get binary() {
    return this.sent.filter((d): d is Float32Array<ArrayBuffer> => typeof d !== "string");
  }
}

const open = (onUpdate?: (text: unknown, revision: number) => void) => {
  let socket: FakeSocket | null = null;
  const handle = openSpeechStream({
    baseUrl: "https://scuttle.test:9/app",
    options: DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
    ...(onUpdate ? { onUpdate } : {}),
    createSocket: (url) => {
      socket = new FakeSocket(url);
      return socket;
    },
  });
  return { handle, socket: socket as unknown as FakeSocket };
};

describe("openSpeechStream", () => {
  it("resolves the voice stream URL from an explicit base URL", () => {
    expect(resolveSpeechStreamUrl("http://127.0.0.1:4310/")).toBe("ws://127.0.0.1:4310/ws/voice");
    expect(resolveSpeechStreamUrl("https://host/x?y=1")).toBe("wss://host/ws/voice");
  });

  it("buffers audio until ready, splits large chunks, and resolves the final text", async () => {
    const { handle, socket } = open();
    expect(socket.url).toBe("wss://scuttle.test:9/ws/voice");
    socket.open();
    expect(socket.json[0]).toEqual({
      type: "start",
      options: DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
    });

    const maxSamples = SPEECH_STREAM_MAX_CHUNK_BYTES / 4;
    handle.sendPcm(new Float32Array(maxSamples + 10));
    expect(socket.binary).toHaveLength(0);

    socket.emit({ type: "ready" });
    await handle.ready;
    expect(socket.binary.map((chunk) => chunk.length)).toEqual([maxSamples, 10]);

    const text = handle.finish();
    expect(socket.json.at(-1)).toEqual({ type: "finish" });
    socket.emit({ type: "finished", text: "ship it" });
    expect(await text).toBe("ship it");
    expect(socket.closed).toBe(true);
  });

  it("sends finish only after ready when finish is requested early", async () => {
    const { handle, socket } = open();
    socket.open();
    const text = handle.finish();
    expect(socket.json.some((m) => m.type === "finish")).toBe(false);
    socket.emit({ type: "ready" });
    expect(socket.json.at(-1)).toEqual({ type: "finish" });
    socket.emit({ type: "finished", text: "" });
    expect(await text).toBe("");
  });

  it("drops stale revisions from live updates", () => {
    const revisions: number[] = [];
    const { socket } = open((_text, revision) => revisions.push(revision));
    socket.open();
    socket.emit({ type: "ready" });
    socket.emit({ type: "update", revision: 2, text: { committed: "a", tentative: "b" } });
    socket.emit({ type: "update", revision: 1, text: null });
    socket.emit({ type: "update", revision: 3, text: null });
    expect(revisions).toEqual([2, 3]);
  });

  it("rejects with the server message on an error event", async () => {
    const { handle, socket } = open();
    socket.open();
    socket.emit({ type: "error", message: "No speech model is installed." });
    await expect(handle.ready).rejects.toThrow("No speech model is installed.");
    await expect(handle.finish()).rejects.toThrow("No speech model is installed.");
  });

  it("times out finish when the server never becomes ready", async () => {
    let socket: FakeSocket | null = null;
    const handle = openSpeechStream({
      options: DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
      baseUrl: "http://host",
      finishTimeoutMs: 5,
      createSocket: (url) => {
        socket = new FakeSocket(url);
        return socket;
      },
    });
    (socket as unknown as FakeSocket).open();
    await expect(handle.finish()).rejects.toThrow("timed out");
  });

  it("rejects when the socket closes before the transcript finishes", async () => {
    const { handle, socket } = open();
    socket.open();
    socket.emit({ type: "ready" });
    const text = handle.finish();
    socket.onclose?.(new CloseEvent("close"));
    await expect(text).rejects.toThrow("closed before the transcript finished");
  });
});
