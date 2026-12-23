import { describe, expect, test } from "bun:test";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS, SPEECH_SAMPLE_RATE } from "@scuttle/contracts";
import type { PcmCapture, PcmCaptureOptions } from "@/speech/browserPcmCapture.ts";
import { startVoiceSession } from "@/speech/voiceSession.ts";

const SPOKEN = SPEECH_SAMPLE_RATE / 2;
const TAIL = SPEECH_SAMPLE_RATE / 4;

function rig(stopFirst: (options: PcmCaptureOptions) => Promise<void>) {
  const transcribed: number[] = [];
  const opened: PcmCaptureOptions[] = [];
  const startCapture = (options: PcmCaptureOptions): Promise<PcmCapture> => {
    opened.push(options);
    if (opened.length > 1) return new Promise(() => undefined);
    return Promise.resolve({
      microphoneId: options.microphoneId,
      stop: () => stopFirst(options),
      cancel: () => undefined,
    });
  };
  const speechApi = async () => ({
    transcribe: async (pcm: Float32Array) => {
      transcribed.push(pcm.length);
      return { text: "heard" };
    },
  });
  const start = () =>
    startVoiceSession(
      {
        options: DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
        microphoneId: "yeti",
        stream: false,
        onLevel: () => undefined,
        onPreview: () => undefined,
        onLimit: () => undefined,
        onMicrophone: () => undefined,
        onMicrophoneGone: () => undefined,
      },
      { startCapture, speechApi },
    );
  return { start, opened, transcribed };
}

describe("finishing while the microphone switches", () => {
  test("keeps the audio the old microphone flushes after finish was pressed", async () => {
    let flush: () => void = () => undefined;
    const { start, opened, transcribed } = rig(
      (options) =>
        new Promise<void>((resolve) => {
          flush = () => {
            options.onChunk(new Float32Array(TAIL));
            resolve();
          };
        }),
    );
    const session = await start();
    opened[0]?.onChunk(new Float32Array(SPOKEN));

    void session.switchMicrophone("default");
    await Bun.sleep(0);
    const finished = session.finish();
    await Bun.sleep(0);
    flush();

    expect(await finished).toBe("heard");
    expect(transcribed).toEqual([SPOKEN + TAIL]);
  });

  test("finishes even when the new microphone never opens", async () => {
    const { start, opened } = rig(async () => undefined);
    const session = await start();
    opened[0]?.onChunk(new Float32Array(SPOKEN));

    void session.switchMicrophone("default");
    await Bun.sleep(0);

    expect(await session.finish()).toBe("heard");
  });
});

describe("live transcription", () => {
  const INPUT = {
    options: DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
    microphoneId: "yeti",
    stream: true,
    onLevel: () => undefined,
    onPreview: () => undefined,
    onLimit: () => undefined,
    onMicrophone: () => undefined,
    onMicrophoneGone: () => undefined,
  };
  const streamRig = () => {
    const log: string[] = [];
    const sent: number[] = [];
    const microphone = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<string>();
    let capture: PcmCaptureOptions | null = null;
    const session = startVoiceSession(INPUT, {
      startCapture: async (options) => {
        capture = options;
        await microphone.promise;
        log.push("microphone");
        return { microphoneId: "yeti", stop: async () => undefined, cancel: () => undefined };
      },
      openStream: async () => {
        log.push("stream");
        return {
          ready: Promise.resolve(),
          sendPcm: (pcm) => sent.push(pcm.length),
          finish: () => finished.promise,
          cancel: () => {
            log.push("stream canceled");
            finished.reject(new Error("Speech stream cancelled."));
          },
        };
      },
      speechApi: async () => ({
        transcribe: async () => {
          log.push("batch");
          return { text: "batched" };
        },
      }),
    });
    return {
      log,
      sent,
      microphone,
      session,
      speak: () => capture?.onChunk(new Float32Array(SPOKEN)),
    };
  };

  test("does not hold the speech engine while the microphone waits for permission", async () => {
    const { log, microphone, session } = streamRig();
    await Bun.sleep(0);
    expect(log).toEqual([]);

    microphone.resolve();
    await session;
    await Bun.sleep(0);

    expect(log).toEqual(["microphone", "stream"]);
  });

  test("sends the words spoken before the stream opened", async () => {
    const { sent, microphone, session, speak } = streamRig();
    speak();
    microphone.resolve();
    await session;
    await Bun.sleep(0);

    expect(sent).toEqual([SPOKEN]);
  });

  test("canceling while it finishes closes the stream and does not transcribe again", async () => {
    const { log, microphone, session, speak } = streamRig();
    microphone.resolve();
    const { finish, cancel } = await session;
    speak();
    await Bun.sleep(0);

    const finishing = finish();
    await Bun.sleep(0);
    cancel();

    expect(await finishing).toBe("");
    expect(log).toEqual(["microphone", "stream", "stream canceled"]);
  });
});

test("gives up on a speech engine that never answers", async () => {
  const options: PcmCaptureOptions[] = [];
  const session = await startVoiceSession(
    {
      options: DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
      microphoneId: "yeti",
      stream: false,
      onLevel: () => undefined,
      onPreview: () => undefined,
      onLimit: () => undefined,
      onMicrophone: () => undefined,
      onMicrophoneGone: () => undefined,
    },
    {
      startCapture: async (capture) => {
        options.push(capture);
        return { microphoneId: "yeti", stop: async () => undefined, cancel: () => undefined };
      },
      speechApi: async () => ({ transcribe: () => new Promise(() => undefined) }),
      transcribeGraceMs: -500,
    },
  );
  options[0]?.onChunk(new Float32Array(SPOKEN));

  await expect(session.finish()).rejects.toThrow("The speech engine took too long.");
});
