import * as Schema from "effect/Schema";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const MAX_SAMPLE_MS = 15_000;
const MIN_SAMPLE_MS = 5;

const plural = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? "" : "s"}`;

const describeDuration = (ms: number): string => {
  if (ms >= HOUR_MS && ms % HOUR_MS === 0) return plural(ms / HOUR_MS, "hour");
  if (ms >= MINUTE_MS) return plural(Math.round(ms / MINUTE_MS), "minute");
  return plural(ms / 1_000, "second");
};

export class TurnTimeoutError extends Schema.TaggedError<TurnTimeoutError>()("TurnTimeoutError", {
  limitMs: Schema.Number,
}) {
  override get message(): string {
    return `Scuttle stopped this turn after ${describeDuration(this.limitMs)} of work, its time limit. Send a message to continue from here. To change the limit, set SCUTTLE_MAX_TURN_MINUTES and restart Scuttle.`;
  }
}

export interface TurnClock {
  readonly workedMs: number;
  readonly sampledAt: number;
}

/** Adds the time since the last sample, unless the turn waited or the machine slept through it. */
export const sampleTurnClock = (
  clock: TurnClock,
  sample: { readonly now: number; readonly waiting: boolean; readonly maxStepMs: number },
): TurnClock => {
  const elapsed = Math.max(0, sample.now - clock.sampledAt);
  return {
    workedMs: clock.workedMs + (sample.waiting ? 0 : Math.min(elapsed, sample.maxStepMs)),
    sampledAt: sample.now,
  };
};

/**
 * Runs a turn and calls `stop` once it has worked past the limit. A run that ignores the stop for
 * `stopWaitMs` is abandoned, so the returned promise always settles.
 */
export const runWithTurnTimeout = <A>(input: {
  readonly limitMs: number | null;
  readonly stopWaitMs: number;
  readonly isWaiting: () => boolean;
  readonly stop: (error: TurnTimeoutError) => void;
  readonly run: () => Promise<A>;
}): Promise<A> => {
  const { limitMs } = input;
  if (limitMs === null) return input.run();
  const sampleMs = Math.min(MAX_SAMPLE_MS, Math.max(MIN_SAMPLE_MS, limitMs / 20));
  return new Promise<A>((resolve, reject) => {
    let clock: TurnClock = { workedMs: 0, sampledAt: performance.now() };
    let abandon: ReturnType<typeof setTimeout> | undefined;
    const sampler = setInterval(() => {
      clock = sampleTurnClock(clock, {
        now: performance.now(),
        waiting: input.isWaiting(),
        maxStepMs: sampleMs * 2,
      });
      if (clock.workedMs < limitMs) return;
      clearInterval(sampler);
      const error = new TurnTimeoutError({ limitMs });
      abandon = setTimeout(() => reject(error), input.stopWaitMs);
      input.stop(error);
    }, sampleMs);
    sampler.unref();
    input
      .run()
      .then(resolve, reject)
      .finally(() => {
        clearInterval(sampler);
        clearTimeout(abandon);
      });
  });
};
