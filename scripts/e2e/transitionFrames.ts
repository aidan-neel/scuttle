import { asRecord } from "./json.ts";

/** One text node: its id, its words, and its opacity times its ancestors'. */
export type Words = readonly [number, string, number];

/**
 * One element in one frame. `y` is in transcript content coordinates when the element scrolls
 * with the transcript, so pops and handovers compare boxes that a scroll does not move; `vy` is
 * where it sits on screen, and `ct`/`cb` bound the part of the screen it can show in, which is
 * what speed and settle checks judge.
 */
export interface Sample {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly vy: number;
  readonly ct: number;
  readonly cb: number;
  readonly w: number;
  readonly h: number;
  readonly area: number;
  readonly clippedH: number;
  readonly unscrolled: number;
  readonly opacity: number;
  readonly text: string | null;
  readonly words: ReadonlyArray<Words>;
}

export interface Frame {
  readonly t: number;
  readonly scroll: readonly [number, number] | null;
  readonly els: ReadonlyArray<{ readonly track: number; readonly id: number; readonly s: Sample }>;
}

const toWords = (raw: ReadonlyArray<unknown>): ReadonlyArray<Words> =>
  raw.map((entry) => {
    const [id, value, opacity] = Array.isArray(entry) ? entry : [];
    return [Number(id), String(value), Number(opacity)] as const;
  });

export const toFrames = (raw: unknown): ReadonlyArray<Frame> =>
  (Array.isArray(raw) ? raw : []).map((value) => {
    const frame = asRecord(value, "transition frame");
    const t = Number(frame.t);
    const scroll = Array.isArray(frame.scroll)
      ? ([Number(frame.scroll[0]), Number(frame.scroll[1])] as const)
      : null;
    const els = (Array.isArray(frame.els) ? frame.els : []).map((entry) => {
      const row = Array.isArray(entry) ? entry : [];
      const [track, id, x, y, vy, ct, cb, w, h, area, clippedH, unscrolled, opacity, text] = row;
      const words = Array.isArray(text) ? toWords(text) : [];

      return {
        track: Number(track),
        id: Number(id),
        s: {
          t,
          x: Number(x),
          y: Number(y),
          vy: Number(vy),
          ct: Number(ct),
          cb: Number(cb),
          w: Number(w),
          h: Number(h),
          area: Number(area),
          clippedH: Number(clippedH),
          unscrolled: Number(unscrolled),
          opacity: Number(opacity),
          text: Array.isArray(text) ? words.map((w) => w[1]).join(" ") : null,
          words,
        },
      };
    });

    return { t, scroll, els };
  });
