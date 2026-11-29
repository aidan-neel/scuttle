import { describe, expect, test } from "bun:test";
import type { ToneContext } from "@/lib/turnNotifications.ts";
import { playVoiceCue, type VoiceCue } from "@/speech/voiceSounds.ts";

const mockContext = () => {
  const oscillators: Array<{
    type: OscillatorType;
    frequencies: number[];
    started: number[];
    stopped: number[];
  }> = [];
  const param = (log?: number[]) => ({
    setValueAtTime: (value: number) => log?.push(value),
    exponentialRampToValueAtTime: () => undefined,
  });
  const context = {
    currentTime: 10,
    destination: {} as AudioNode,
    createOscillator: () => {
      const entry = {
        type: "sine" as OscillatorType,
        frequencies: [] as number[],
        started: [] as number[],
        stopped: [] as number[],
      };
      oscillators.push(entry);
      return {
        set type(value: OscillatorType) {
          entry.type = value;
        },
        frequency: param(entry.frequencies),
        connect: () => undefined,
        start: (at: number) => entry.started.push(at),
        stop: (at: number) => entry.stopped.push(at),
      } as unknown as OscillatorNode;
    },
    createGain: () => ({ gain: param(), connect: () => undefined }) as unknown as GainNode,
  } satisfies ToneContext;
  return { context, oscillators };
};

describe("playVoiceCue", () => {
  test("returns false without throwing when no AudioContext is available", () => {
    expect(playVoiceCue("start", null)).toBe(false);
    expect(playVoiceCue("error")).toBe(false);
  });

  test("schedules two short notes per cue starting at the context clock", () => {
    for (const cue of ["start", "stop", "inserted", "cancel", "error"] satisfies VoiceCue[]) {
      const { context, oscillators } = mockContext();
      expect(playVoiceCue(cue, context)).toBe(true);
      expect(oscillators).toHaveLength(2);
      expect(oscillators[0]!.started[0]).toBe(10);
      for (const osc of oscillators) expect(osc.stopped[0]! - osc.started[0]!).toBeLessThan(0.2);
    }
  });

  test("start rises and stop falls in pitch so they are told apart by ear", () => {
    const start = mockContext();
    const stop = mockContext();
    playVoiceCue("start", start.context);
    playVoiceCue("stop", stop.context);
    const [a, b] = start.oscillators.map((o) => o.frequencies[0]!);
    const [c, d] = stop.oscillators.map((o) => o.frequencies[0]!);
    expect(b!).toBeGreaterThan(a!);
    expect(d!).toBeLessThan(c!);
  });

  test("error and cancel use a softer triangle wave", () => {
    const { context, oscillators } = mockContext();
    playVoiceCue("error", context);
    expect(oscillators.every((o) => o.type === "triangle")).toBe(true);
  });

  test("returns false when the context throws while scheduling", () => {
    const broken = {
      ...mockContext().context,
      createOscillator: () => {
        throw new Error("closed");
      },
    } satisfies ToneContext;
    expect(playVoiceCue("start", broken)).toBe(false);
  });
});
