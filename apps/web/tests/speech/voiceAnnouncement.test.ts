import { describe, expect, test } from "bun:test";
import { NO_MICROPHONES } from "@/speech/microphoneModel.ts";
import { voiceAnnouncement } from "@/speech/voiceAnnouncement.ts";
import { IDLE_PHASE, noSpeechProblem } from "@/speech/voiceModel.ts";

const GRANTED = { ...NO_MICROPHONES, access: "granted", defaultLabel: "Yeti Nano" } as const;
const quiet = { phase: IDLE_PHASE, fallback: null, notice: null, outcome: null } as const;
const recording = {
  ...quiet,
  phase: {
    kind: "recording",
    origin: "inline",
    targetId: null,
    microphone: null,
    switching: false,
  },
} as const;

describe("voiceAnnouncement", () => {
  test("says nothing at rest and reports how dictation ended", () => {
    expect(voiceAnnouncement(quiet, GRANTED)).toBe("");
    expect(voiceAnnouncement({ ...quiet, outcome: "canceled" }, GRANTED)).toBe(
      "Dictation canceled",
    );
    expect(voiceAnnouncement({ ...quiet, outcome: "inserted" }, GRANTED)).toBe(
      "Dictation inserted",
    );
  });

  test("asks for permission while the browser is waiting for an answer", () => {
    const phase = { kind: "preparing", origin: "inline", targetId: null } as const;
    expect(voiceAnnouncement({ ...quiet, phase }, { ...GRANTED, access: "prompt" })).toBe(
      "Allow microphone…",
    );
    expect(voiceAnnouncement({ ...quiet, phase }, GRANTED)).toBe("Starting microphone…");
  });

  test("names the microphone in use, or the one that took over", () => {
    expect(voiceAnnouncement(recording, GRANTED)).toBe("Listening on Yeti Nano");
    expect(voiceAnnouncement(recording, NO_MICROPHONES)).toBe("Listening");
    const fallback = { wanted: "Headset", lost: true };
    expect(voiceAnnouncement({ ...recording, fallback }, GRANTED)).toBe(
      "Headset disconnected. Listening on Yeti Nano instead.",
    );
  });

  test("reads a problem with its detail", () => {
    const phase = { kind: "error", problem: noSpeechProblem("Headset"), targetId: null } as const;
    expect(voiceAnnouncement({ ...quiet, phase }, GRANTED)).toStartWith(
      "No speech detected. Headset didn’t pick up any words.",
    );
  });
});
