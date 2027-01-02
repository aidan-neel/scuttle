import { open } from "node:fs/promises";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import { isoFromString, makeLimitWindow, type LimitProbe, unavailable } from "./limitWindows.ts";

const billing = Schema.decodeUnknownOption(
  Schema.Struct({
    ctx: Schema.Struct({
      config: Schema.Struct({
        creditUsagePercent: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
        currentPeriod: Schema.optionalKey(
          Schema.Struct({
            type: Schema.optionalKey(Schema.String),
            end: Schema.optionalKey(Schema.String),
          }),
        ),
        billingPeriodEnd: Schema.optionalKey(Schema.String),
      }),
    }),
  }),
);

const missing = () => unavailable("No recent Grok Build usage.");
const MAX_BYTES = 512 * 1024;

export const probeGrokLimits: LimitProbe = async ({ homeDir, nowMs }) => {
  if (!homeDir) return missing();
  const file = await open(join(homeDir, "logs", "unified.jsonl"), "r").catch(() => null);
  if (!file) return missing();
  try {
    const { size } = await file.stat();
    const length = Math.min(size, MAX_BYTES);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, size - length);
    for (const line of buffer.toString("utf8", 0, bytesRead).split("\n").reverse()) {
      if (!line.includes("billing: fetched credits config")) continue;
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        continue;
      }
      const result = billing(raw);
      if (result._tag === "None") return missing();
      const { creditUsagePercent, currentPeriod, billingPeriodEnd } = result.value.ctx.config;
      const resetsAt = isoFromString(currentPeriod?.end ?? billingPeriodEnd);
      if (!resetsAt || Date.parse(resetsAt) <= nowMs) return missing();
      const weekly = currentPeriod?.type === "USAGE_PERIOD_TYPE_WEEKLY";
      const monthly = currentPeriod?.type === "USAGE_PERIOD_TYPE_MONTHLY";
      return {
        kind: "windows",
        source: "local",
        windows: [
          makeLimitWindow({
            id: "grok-credits",
            label: weekly ? "Weekly" : monthly ? "Monthly" : "Credits",
            kind: weekly ? "weekly" : monthly ? "monthly" : "other",
            usedPercent: creditUsagePercent,
            resetsAt,
          }),
        ],
      };
    }
    return missing();
  } finally {
    await file.close();
  }
};
