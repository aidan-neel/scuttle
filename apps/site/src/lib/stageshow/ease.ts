export type Bezier = readonly [number, number, number, number];

export const EASE = {
  arrive: [0.25, 0.8, 0.25, 1],
  travel: [0.45, 0, 0.1, 1],
} as const satisfies Record<string, Bezier>;

export const bezier = ([x1, y1, x2, y2]: Bezier): ((t: number) => number) => {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const x = (u: number) => ((ax * u + bx) * u + cx) * u;
  const slope = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let u = t;
    for (let i = 0; i < 8; i += 1) {
      const d = slope(u);
      if (Math.abs(d) < 1e-6) break;
      const next = u - (x(u) - t) / d;
      if (next < 0 || next > 1) break;
      u = next;
    }
    if (Math.abs(x(u) - t) > 1e-6) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 40; i += 1) {
        u = (lo + hi) / 2;
        if (x(u) < t) lo = u;
        else hi = u;
      }
    }
    return ((ay * u + by) * u + cy) * u;
  };
};
