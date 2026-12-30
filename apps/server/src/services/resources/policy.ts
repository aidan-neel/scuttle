import * as Schema from "effect/Schema";

export type Pressure = "normal" | "warning" | "critical";

const positive = Schema.decodeUnknownSync(
  Schema.FiniteFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 65536 })),
);
const PRESSURE_IDLE_MS = 3 * 60_000;

export const resourceLimits = (env: Readonly<Record<string, string | undefined>>) => ({
  intervalMs: 10_000,
  previewIdleMs: positive(env.SCUTTLE_PREVIEW_IDLE_MINUTES ?? "15") * 60_000,
  previewRssBytes: positive(env.SCUTTLE_PREVIEW_MAX_RSS_MB ?? "2048") * 1024 ** 2,
  memory: { warning: 0.88, critical: 0.95, margin: 0.03 },
  cpu: { warning: 0.85, critical: 0.97, margin: 0.05 },
});

export type ResourceLimits = ReturnType<typeof resourceLimits>;

export const classify = (
  used: number,
  previous: Pressure,
  limits: ResourceLimits["memory"],
): Pressure => {
  if (
    used >= limits.critical ||
    (previous === "critical" && used >= limits.critical - limits.margin)
  )
    return "critical";
  if (used >= limits.warning || (previous !== "normal" && used >= limits.warning - limits.margin))
    return "warning";
  return "normal";
};

/** How long an unused preview tab stays open: less while the computer is short of memory. */
export const previewIdleLimit = (memory: Pressure, limits: ResourceLimits): number =>
  memory === "normal" ? limits.previewIdleMs : Math.min(limits.previewIdleMs, PRESSURE_IDLE_MS);

export const workerBlock = (memory: Pressure, cpu: Pressure) =>
  memory === "critical" ? "memory" : cpu === "critical" ? "cpu" : null;
