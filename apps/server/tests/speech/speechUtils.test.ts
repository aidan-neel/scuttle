import { describe, expect, test } from "bun:test";
import { createSpeechAudio } from "../../src/speech/audio.ts";
import {
  makeSpeechTextCorrector,
  normalizeSpeechCustomWords,
  speechRecognitionWords,
} from "../../src/speech/customWords.ts";
import { removeSpeechFillerWords } from "../../src/speech/fillerWords.ts";
import { DEFAULT_SPEECH_MODEL_ID } from "@scuttle/contracts";
import {
  getSpeechModel,
  getSpeechModels,
  isSpeechPlatformSupported,
} from "../../src/speech/model.ts";
import { SILERO_VAD } from "../../src/speech/silero.ts";

describe("speech customWords", () => {
  test("replaces exact case-insensitive aliases such as TJ Joat -> T3 Code", () => {
    const dictionary = [{ term: "T3 Code", aliases: ["TJ Joat", "tea tree code"] }];
    const correct = makeSpeechTextCorrector(["T3 Code"], dictionary);
    expect(correct("Open TJ Joat and check tj joat now.")).toBe(
      "Open T3 Code and check T3 Code now.",
    );
    expect(makeSpeechTextCorrector([], dictionary)("Try tea tree code today")).toBe(
      "Try T3 Code today",
    );
  });

  test("fuzzy-matches preferred terms using Soundex/Levenshtein and preserves case", () => {
    const correct = makeSpeechTextCorrector(["Scuttle", "Kubernetes", "Anthropic"]);
    expect(correct("Check Skuttle and Kubernetis with anthropik")).toBe(
      "Check Scuttle and Kubernetes with Anthropic",
    );
    expect(correct("SKUTTLE is fast")).toBe("SCUTTLE is fast");
    expect(correct("Skuttle's config")).toBe("Scuttle's config");
  });

  test("normalizes custom words and caps recognition words", () => {
    const normalized = normalizeSpeechCustomWords([
      { term: "  Scuttle  ", aliases: ["skuttle", "SCUTTLE", "  scuttle app "] },
      { term: "scuttle", aliases: ["dup"] },
    ]);
    expect(normalized).toEqual([{ term: "Scuttle", aliases: ["skuttle", "scuttle app"] }]);
    expect(speechRecognitionWords(["HintOne"], ["WordA", "WordB"])).toEqual([
      "HintOne",
      "WordA",
      "WordB",
    ]);
  });
});

describe("speech fillerWords", () => {
  test("removes universal and language-specific fillers without harming real words", () => {
    expect(removeSpeechFillerWords("Um, uh, open the umbrella, uhm, please.", "en")).toBe(
      "open the umbrella, please.",
    );
    expect(removeSpeechFillerWords("Ähm, das ist, äh, gut.", "de")).toBe("das ist, gut.");
    expect(removeSpeechFillerWords("Euh bonjour", "fr")).toBe("bonjour");
  });
});

describe("speech audio", () => {
  const frame = 512;
  const make = (overrides = {}) =>
    createSpeechAudio({
      frameSamples: frame,
      filterSilence: true,
      nativeStreaming: false,
      longForm: false,
      maxAudioMs: 0,
      ...overrides,
    });
  const frames = (count: number) =>
    Float32Array.from({ length: count * frame }, (_, i) => (Math.floor(i / frame) + 1) / 1000);
  const seconds = (n: number) => Math.floor((n * 16_000) / frame);

  test("retains pre-roll, onset and offline/streaming tails without duplicating edges", () => {
    for (const nativeStreaming of [false, true]) {
      const audio = make({ nativeStreaming });
      const pcm = frames(100);
      const chunks: Float32Array[] = [];
      for (let i = 0; i < 100; i++) {
        audio.append(pcm.subarray(i * frame, (i + 1) * frame));
        audio.score(i, [i >= 20 && i < 24 ? 0.9 : 0]);
        chunks.push(...audio.take());
      }
      chunks.push(...audio.take(true));
      const retained = chunks.flatMap((chunk) => [...chunk]);
      expect(retained).toEqual([
        ...pcm.subarray(6 * frame, (24 + (nativeStreaming ? 52 : 15)) * frame),
      ]);
    }
  });

  test("handles silence, short speech, partial last frame, and pause-aware chunking", () => {
    const silence = make();
    silence.append(new Float32Array(frame * 4 + 7));
    silence.score(0, [0, 0, 0, 0, 0]);
    expect(silence.take(true)).toEqual([]);

    const short = make();
    short.append(new Float32Array([0.2, 0.1]));
    short.score(0, [0.8]);
    expect([...short.take(true)[0]!]).toEqual([...new Float32Array([0.2, 0.1])]);

    const chunker = make({ filterSilence: false });
    const pcm = frames(seconds(100));
    const chunks: Float32Array[] = [];
    for (let start = 0; start < pcm.length; start += frame * 7) {
      const piece = pcm.subarray(start, start + frame * 7);
      chunker.append(piece);
      chunker.score(
        start / frame,
        Array.from({ length: piece.length / frame }, (_, i) => {
          const t = ((start / frame + i) * frame) / 16_000;
          return (t >= 28 && t < 29) || (t >= 55 && t < 56) ? 0 : 1;
        }),
      );
      chunks.push(...chunker.take());
    }
    chunks.push(...chunker.take(true));
    expect(chunks.length).toBeGreaterThan(1);
    expect(Float32Array.from(chunks.flatMap((chunk) => [...chunk]))).toEqual(pcm);
    expect(chunks.every((chunk) => chunk.length <= 40 * 16_000)).toBe(true);
  });
});

describe("speech catalog and platform", () => {
  test("loads catalog models and pinned silero definition", () => {
    expect(getSpeechModels().length).toBeGreaterThan(5);
    expect(getSpeechModel(DEFAULT_SPEECH_MODEL_ID)?.name).toBe("Parakeet Unified English 0.6B");
    expect(SILERO_VAD.size).toBe(1_241_056);
    expect(SILERO_VAD.sha256).toBe(
      "0d871a800c420fdd5d1b17a3aea4296d1c39608f0ff4a9295eb76457eb1c88e6",
    );
    expect(isSpeechPlatformSupported("linux", "x64")).toBe(true);
    expect(isSpeechPlatformSupported("darwin", "arm64")).toBe(true);
    expect(isSpeechPlatformSupported("linux", "x64", "musl")).toBe(false);
    expect(isSpeechPlatformSupported("freebsd", "x64")).toBe(false);
  });
});
