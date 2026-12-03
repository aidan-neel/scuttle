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
