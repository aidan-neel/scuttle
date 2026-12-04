import type { BotIdleRoutine } from "@/lib/botMood.ts";

export const BOT_IDLE_BEAT_MS = {
  look: 2_200,
  peek: 2_000,
  stretch: 2_200,
  blink: 1_200,
} as const;

export type BotIdleBeat = keyof typeof BOT_IDLE_BEAT_MS;

export const IDLE_BEAT_MIN_GAP_MS = 6_000;
export const IDLE_BEAT_MAX_GAP_MS = 12_000;
const BLINK_CHANCE = 0.35;

export const idleBeatGapMs = (roll: number): number =>
  Math.round(IDLE_BEAT_MIN_GAP_MS + roll * (IDLE_BEAT_MAX_GAP_MS - IDLE_BEAT_MIN_GAP_MS));

export const idleBeatFor = (routine: BotIdleRoutine, roll: number): BotIdleBeat =>
  roll < BLINK_CHANCE ? "blink" : routine;

export const pickOne = <T>(items: ReadonlyArray<T>, roll: number): T | undefined =>
  items[Math.min(items.length - 1, Math.floor(roll * items.length))];

export interface IdleBeatTarget {
  readonly routine: BotIdleRoutine;
  readonly play: (beat: BotIdleBeat) => void;
  readonly stop: () => void;
}

export interface IdleBeatClock {
  readonly setTimer: (run: () => void, ms: number) => () => void;
  readonly random: () => number;
}

interface IdleBeatSchedulerOptions {
  readonly clock: IdleBeatClock;
  readonly targets: () => ReadonlyArray<IdleBeatTarget>;
}

export const createIdleBeatScheduler = ({ clock, targets }: IdleBeatSchedulerOptions) => {
  let cancel: (() => void) | null = null;
  let playing: IdleBeatTarget | null = null;

  const finish = () => {
    playing?.stop();
    playing = null;
  };

  const wait = () => {
    cancel = clock.setTimer(fire, idleBeatGapMs(clock.random()));
  };

  const fire = () => {
    const target = pickOne(targets(), clock.random());
    if (target === undefined) {
      wait();
      return;
    }

    const beat = idleBeatFor(target.routine, clock.random());
    target.play(beat);
    playing = target;
    cancel = clock.setTimer(() => {
      finish();
      wait();
    }, BOT_IDLE_BEAT_MS[beat]);
  };

  return {
    resume: () => {
      if (cancel === null) wait();
    },
    pause: () => {
      cancel?.();
      cancel = null;
      finish();
    },
  };
};
